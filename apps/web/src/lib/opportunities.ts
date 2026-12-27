import "server-only";
import { sql } from "drizzle-orm";
import { DEFAULT_OPPORTUNITY_PREFS, scoreOpportunities, type OfferData, type OpportunityResult, type ScoreItem } from "@radar/core";
import { getDb, mlCategories } from "@radar/db";
import { getSettings } from "./data";

export interface Opportunity {
  id: string;
  name: string;
  pictureUrl: string | null;
  permalink: string | null;
  categoryId: string;
  categoryPath: string;
  categoryIds: string[];
  position: number;
  positions: { day: number; position: number }[];
  /** null = sem dados de ofertas (o ML pode bloquear essa leitura) */
  listings: number | null;
  sellers: number | null;
  hasOffers: boolean;
  priceMin: number | null;
  priceMedian: number | null;
  priceMax: number | null;
  fullShare: number;
  officialShare: number;
  catalogAgeDays: number | null;
  result: OpportunityResult;
}

export interface OpportunityFilters {
  category?: string;
  maxListings?: number;
  priceMin?: number;
  priceMax?: number;
  noFull?: boolean;
  onlyNew?: boolean;
  sort?: "score" | "momentum" | "gap" | "niche" | "position" | "listings" | "price";
}

type Row = {
  product_id: string;
  pos: number;
  cats: string[];
  cat: string;
  h: { d: number; p: number }[] | null;
  days: number | null;
  listings_count: number | null;
  sellers_count: number | null;
  price_min: string | null;
  price_median: string | null;
  price_max: string | null;
  full_count: number | null;
  official_count: number | null;
  offers_read: number | null;
  top_seller: number | null;
  week_listings: number | null;
  week_basic: boolean | null;
  /** retrato só com preços (ofertas bloqueadas pelo ML): sem contagem de anúncios e vendedores */
  basic: boolean | null;
  week_price_median: string | null;
  entered_later: boolean | null;
  name: string;
  picture_url: string | null;
  permalink: string | null;
  catalog_age_days: number | null;
  first_seen_days: number | null;
  cat_path: string | null;
};

const num = (v: string | null) => (v == null ? null : Number(v));

/** Dia mais recente com ranking coletado (ou null se a coleta nunca rodou). */
export async function latestRankDay(): Promise<string | null> {
  const r = await getDb().execute<{ d: string | null }>(sql`select max(day)::text as d from ml_bestseller_ranks`);
  return r[0]?.d ?? null;
}

/**
 * Todas as oportunidades do último dia coletado, já com score. A agregação (posição do dia,
 * histórico de 14 dias, último retrato da concorrência) é feita no banco: uma linha por produto.
 */
export async function loadOpportunities(): Promise<{ day: string | null; items: Opportunity[]; offersAvailable: boolean; pricesAvailable: boolean }> {
  const db = getDb();
  const day = await latestRankDay();
  if (!day) return { day: null, items: [], offersAvailable: false, pricesAvailable: false };
  const [rows, settings] = await Promise.all([
    db.execute<Row>(sql`
      with today as (
        select r.product_id, min(r.position) as pos,
               array_agg(distinct r.category_id) as cats,
               (array_agg(r.category_id order by coalesce(mc.level, 0) desc, r.position))[1] as cat
        from ml_bestseller_ranks r
        left join ml_categories mc on mc.id = r.category_id
        where r.day = ${day}::date and r.type = 'PRODUCT'
        group by r.product_id
      ),
      daily as (
        select product_id, day, min(position) as pos
        from ml_bestseller_ranks
        where day > ${day}::date - 14 and product_id in (select product_id from today)
        group by product_id, day
      ),
      hist as (
        select product_id,
               json_agg(json_build_object('d', day - (${day}::date - 13), 'p', pos) order by day) as h,
               count(*)::int as days
        from daily group by product_id
      ),
      snap as (
        select distinct on (product_id) *
        from ml_offer_snapshots
        where product_id in (select product_id from today)
        order by product_id, day desc
      ),
      week as (
        select distinct on (product_id) product_id, listings_count, price_median, (jsonb_typeof(offers) = 'object') as basic
        from ml_offer_snapshots
        where day <= ${day}::date - 7 and product_id in (select product_id from today)
        order by product_id, day desc
      )
      select t.product_id, t.pos, t.cats, t.cat, h.h, h.days,
             s.listings_count, s.sellers_count, s.price_min, s.price_median, s.price_max,
             s.full_count, s.official_count, coalesce(jsonb_array_length(s.offers), 0) as offers_read,
             w.listings_count as week_listings, w.basic as week_basic, w.price_median as week_price_median,
             (jsonb_typeof(s.offers) = 'object') as basic,
             (select count(*)::int from jsonb_array_elements(s.offers) o where o->>'s' = (
                select o2->>'s' from jsonb_array_elements(s.offers) o2 group by o2->>'s' order by count(*) desc limit 1
             )) as top_seller,
             (p.first_seen > (select min(day) from ml_bestseller_ranks)) as entered_later,
             p.name, p.picture_url, p.permalink,
             (current_date - p.catalog_created_at::date) as catalog_age_days,
             (${day}::date - p.first_seen) as first_seen_days,
             c.path as cat_path
      from today t
      left join snap s on s.product_id = t.product_id
      join ml_catalog_products p on p.id = t.product_id
      left join hist h on h.product_id = t.product_id
      left join week w on w.product_id = t.product_id
      left join ml_categories c on c.id = t.cat
    `),
    getSettings(),
  ]);
  const prefs = { ...DEFAULT_OPPORTUNITY_PREFS, priceMinPref: settings.oppPriceMin, priceMaxPref: settings.oppPriceMax };

  const scoreItems: ScoreItem[] = [];
  const base = rows.map((r) => {
    const read = r.basic ? 0 : r.offers_read || 0;
    const positions = (r.h ?? []).map((x) => ({ day: x.d, position: x.p }));
    const hasOffers = r.listings_count != null;
    const counts = hasOffers && !r.basic; // contagens de anúncios e vendedores existem
    const offers: OfferData | null = hasOffers
      ? {
          listings: counts ? r.listings_count! : null,
          listingsWeekAgo: counts && !r.week_basic ? r.week_listings : null,
          fullShare: read ? (r.full_count ?? 0) / read : 0,
          officialShare: read ? (r.official_count ?? 0) / read : 0,
          priceMin: num(r.price_min),
          priceMedian: num(r.price_median),
          priceMax: num(r.price_max),
          priceMedianWeekAgo: num(r.week_price_median),
          topSellerShare: read ? (r.top_seller ?? 0) / read : null,
          offersRead: read,
        }
      : null;
    scoreItems.push({
      id: r.product_id,
      categoryId: r.cat,
      input: {
        position: r.pos,
        positionHistory: positions,
        daysInTop: r.days ?? 1,
        categoriesCount: r.cats.length,
        firstSeenDaysAgo: r.first_seen_days,
        enteredAfterStart: !!r.entered_later,
        catalogAgeDays: r.catalog_age_days,
        offers,
      },
    });
    return { r, positions, offers, hasOffers };
  });
  const results = scoreOpportunities(scoreItems, prefs);

  const items = base.map(({ r, positions, offers, hasOffers }): Opportunity => ({
    id: r.product_id,
    name: r.name,
    pictureUrl: r.picture_url,
    permalink: r.permalink,
    categoryId: r.cat,
    categoryPath: r.cat_path ?? r.cat,
    categoryIds: r.cats,
    position: r.pos,
    positions,
    listings: offers?.listings ?? null,
    sellers: offers?.listings != null ? r.sellers_count : null,
    hasOffers,
    priceMin: offers?.priceMin ?? null,
    priceMedian: offers?.priceMedian ?? null,
    priceMax: offers?.priceMax ?? null,
    fullShare: offers?.fullShare ?? 0,
    officialShare: offers?.officialShare ?? 0,
    catalogAgeDays: r.catalog_age_days,
    result: results.get(r.product_id)!,
  }));
  // true = há contagem de anúncios (modo completo); só preços não conta
  const offersAvailable = items.some((i) => i.listings != null);
  return { day, items, offersAvailable, pricesAvailable: items.some((i) => i.hasOffers) };
}

/** Mapa categoria -> categoria raiz (para filtrar por categoria de 1º nível). */
export async function categoryTree() {
  const cats = await getDb()
    .select({ id: mlCategories.id, name: mlCategories.name, parentId: mlCategories.parentId, level: mlCategories.level, enabled: mlCategories.enabled })
    .from(mlCategories);
  const byId = new Map(cats.map((c) => [c.id, c]));
  const rootOf = (id: string) => {
    const c = byId.get(id);
    return c?.parentId ?? id;
  };
  return { cats, byId, rootOf };
}

export function applyFilters(items: Opportunity[], f: OpportunityFilters, rootOf: (id: string) => string) {
  let out = items.filter((o) => {
    if (f.category && !o.categoryIds.some((c) => c === f.category || rootOf(c) === f.category)) return false;
    if (f.maxListings != null && o.listings != null && o.listings > f.maxListings) return false;
    const ticket = o.priceMedian ?? o.priceMin;
    if (f.priceMin != null && (ticket == null || ticket < f.priceMin)) return false;
    if (f.priceMax != null && (ticket == null || ticket > f.priceMax)) return false;
    if (f.noFull && o.fullShare > 0) return false;
    if (f.onlyNew && (o.catalogAgeDays == null || o.catalogAgeDays > 90)) return false;
    return true;
  });
  const sorters: Record<NonNullable<OpportunityFilters["sort"]>, (a: Opportunity, b: Opportunity) => number> = {
    score: (a, b) => b.result.score - a.result.score || a.position - b.position,
    position: (a, b) => a.position - b.position || b.result.score - a.result.score,
    momentum: (a, b) => b.result.momentum.score - a.result.momentum.score || b.result.score - a.result.score,
    gap: (a, b) => (b.result.gap?.score ?? -1) - (a.result.gap?.score ?? -1) || b.result.score - a.result.score,
    niche: (a, b) => (b.result.niche?.score ?? -1) - (a.result.niche?.score ?? -1) || b.result.score - a.result.score,
    listings: (a, b) => (a.listings ?? Infinity) - (b.listings ?? Infinity) || b.result.score - a.result.score,
    price: (a, b) => (a.priceMedian ?? Infinity) - (b.priceMedian ?? Infinity),
  };
  out = out.sort(sorters[f.sort ?? "score"]);
  return out;
}
