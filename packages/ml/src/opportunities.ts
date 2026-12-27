import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, mlBestsellerRanks, mlCatalogProducts, mlCategories, mlOfferSnapshots } from "@radar/db";
import { median } from "@radar/core";
import { MlError } from "./auth";
import { isPolicyAgentBlock } from "./api";
import { getCatalogProduct, getCategory, getHighlights, getProductOffers, mapLimit, ROOT_CATEGORIES, type CatalogProduct, type ProductOffers } from "./catalog";

export const todayBrt = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

/**
 * Carrega as categorias raiz e suas filhas diretas em ml_categories.
 * Não altera `enabled` de categorias já existentes (o usuário pode ter ligado/desligado).
 */
export async function syncCategoryTree(): Promise<number> {
  const db = getDb();
  let count = 0;
  for (const root of ROOT_CATEGORIES) {
    let cat;
    try {
      cat = await getCategory(root.id);
    } catch (err) {
      if (err instanceof MlError && err.status === 404) continue;
      throw err;
    }
    const rows = [
      { id: cat.id, name: cat.name, parentId: null, level: 1, path: cat.name, totalItems: cat.totalItems, enabled: root.enabled },
      ...cat.children.map((ch) => ({
        id: ch.id,
        name: ch.name,
        parentId: cat.id,
        level: 2,
        path: `${cat.name} > ${ch.name}`,
        totalItems: ch.totalItems,
        enabled: root.enabled,
      })),
    ];
    await db
      .insert(mlCategories)
      .values(rows)
      .onConflictDoUpdate({
        target: mlCategories.id,
        set: { name: sql`excluded.name`, parentId: sql`excluded.parent_id`, level: sql`excluded.level`, path: sql`excluded.path`, totalItems: sql`excluded.total_items` },
      });
    count += rows.length;
  }
  return count;
}

/** Quantas respostas 403 PolicyAgent seguidas em /products/{id}/items interrompem o passo de ofertas. */
export const OFFERS_BLOCK_THRESHOLD = 5;

export const OFFERS_BLOCK_MESSAGE =
  "O Mercado Livre bloqueia GET /products/{id}/items (403 PolicyAgent) para a aplicação: não há contagem de anúncios nem de vendedores. " +
  "A coleta segue sem ela: tenta o preço do vencedor em GET /products/{id} e, se ele vier vazio, grava só o ranking (nota = Embalo). " +
  "Se o ML liberar o recurso, a coleta volta sozinha ao modo completo.";

/** Modo reduzido: depois de N produtos sem nenhum preço, para de buscar o detalhe só por preço (o ML devolve buy_box_winner nulo quando não há competição de catálogo). */
export const PRICE_PROBE_LIMIT = 60;

export interface BestsellerRun {
  categories: number;
  ranks: number;
  products: number;
  newProducts: number;
  snapshots: number;
  /** retratos gravados só com preço (modo reduzido, ofertas bloqueadas) */
  priceSnapshots: number;
  /** produtos lidos em modo reduzido sem nenhum preço (sem oferta vencedora ou formato inesperado) */
  noPrice: number;
  /** o preço do vencedor não veio em nenhum dos primeiros produtos: a coleta deixou de buscá-lo */
  pricesUnavailable: boolean;
  errors: string[];
  /** definido quando o passo de ofertas foi interrompido por bloqueio de permissão (403 PolicyAgent) */
  offersBlocked?: string;
  /** só no dry-run: amostra do que seria gravado */
  sample?: { id: string; name: string; listings: number; priceMin: number | null }[];
}

/** Retrato só de preços (modo reduzido): listings/sellers 0 e `offers` como objeto marcam "sem contagem". */
export function priceOnlySnapshot(id: string, day: string, p: CatalogProduct) {
  if (p.winnerPrice == null && p.priceMin == null) return null;
  const min = p.priceMin ?? p.winnerPrice;
  const max = p.priceMax ?? p.winnerPrice;
  return {
    productId: id,
    day,
    listingsCount: 0,
    sellersCount: 0,
    priceMin: min,
    priceMedian: p.winnerPrice ?? (min != null && max != null ? (min + max) / 2 : null),
    priceMax: max,
    fullCount: 0,
    officialCount: 0,
    freeShippingShare: null,
    premiumShare: null,
    offers: { basic: true, winner: { p: p.winnerPrice, f: p.winnerFull, o: p.winnerOfficial } },
  };
}

/**
 * Coleta diária: ranking de mais vendidos de cada categoria habilitada + retrato da
 * concorrência (anúncios, preços, Full, oficiais) de cada produto de catálogo que apareceu.
 */
export async function collectBestsellers(opts: { limitCategories?: number; dryRun?: boolean; log?: (m: string) => void } = {}): Promise<BestsellerRun> {
  const db = getDb();
  const log = opts.log ?? (() => {});
  const day = todayBrt();
  const run: BestsellerRun = { categories: 0, ranks: 0, products: 0, newProducts: 0, snapshots: 0, priceSnapshots: 0, noPrice: 0, pricesUnavailable: false, errors: [] };

  // no dry-run as categorias vêm da lista fixa de raízes, sem tocar no banco
  let cats = opts.dryRun
    ? ROOT_CATEGORIES.filter((r) => r.enabled).map((r) => ({ id: r.id, path: r.id }))
    : await db.select({ id: mlCategories.id, path: mlCategories.path }).from(mlCategories).where(eq(mlCategories.enabled, true));
  if (!cats.length && !opts.dryRun) {
    // primeira coleta num banco novo: carrega a árvore de categorias antes
    log("nenhuma categoria cadastrada: sincronizando a árvore de categorias primeiro");
    log(`${await syncCategoryTree()} categorias sincronizadas`);
    cats = await db.select({ id: mlCategories.id, path: mlCategories.path }).from(mlCategories).where(eq(mlCategories.enabled, true));
  }
  if (!cats.length) throw new Error("Nenhuma categoria habilitada em ml_categories.");
  if (opts.limitCategories) cats = cats.slice(0, opts.limitCategories);

  // 1) rankings
  const productIds = new Set<string>();
  const productCategory = new Map<string, string>();
  await mapLimit(cats, 3, async (c) => {
    try {
      const hl = await getHighlights(c.id);
      run.categories++;
      if (!hl.length) return;
      for (const h of hl) {
        if (h.type === "PRODUCT") {
          productIds.add(h.id);
          if (!productCategory.has(h.id)) productCategory.set(h.id, c.id);
        }
      }
      run.ranks += hl.length;
      if (opts.dryRun) return;
      await db
        .insert(mlBestsellerRanks)
        .values(hl.map((h) => ({ productId: h.id, categoryId: c.id, day, position: h.position, type: h.type })))
        .onConflictDoUpdate({
          target: [mlBestsellerRanks.productId, mlBestsellerRanks.categoryId, mlBestsellerRanks.day],
          set: { position: sql`excluded.position`, type: sql`excluded.type` },
        });
      await db.update(mlCategories).set({ lastScannedAt: new Date() }).where(eq(mlCategories.id, c.id));
    } catch (err) {
      if (err instanceof MlError && err.status === 401) throw err;
      run.errors.push(`categoria ${c.id}: ${(err as Error).message}`);
    }
  });
  log(`${run.categories} categorias, ${run.ranks} posições, ${productIds.size} produtos de catálogo`);

  // 2) produtos e concorrência (cada produto uma vez, mesmo que esteja em várias categorias)
  const ids = [...productIds];
  const known = new Set(
    ids.length && !opts.dryRun
      ? (await db.select({ id: mlCatalogProducts.id }).from(mlCatalogProducts).where(inArray(mlCatalogProducts.id, ids))).map((r) => r.id)
      : [],
  );
  const sample: { id: string; name: string; listings: number; priceMin: number | null }[] = [];
  let done = 0;
  let policyStreak = 0; // 403 PolicyAgent seguidos nas ofertas (circuit breaker)
  await mapLimit(ids, 4, async (id) => {
    try {
      let prod: CatalogProduct | null = null;
      // detalhe do produto: sempre que o produto é novo, e todo dia em modo reduzido (é de onde vêm os preços)
      const needProduct = !known.has(id) || (!!run.offersBlocked && !run.pricesUnavailable);
      if (needProduct) prod = await getCatalogProduct(id);
      if (!known.has(id)) {
        const p = prod!;
        run.newProducts++;
        if (opts.dryRun && sample.length < 15) sample.push({ id, name: p.name, listings: -1, priceMin: p.priceMin });
        if (!opts.dryRun)
          await db
            .insert(mlCatalogProducts)
            .values({
              id: p.id,
              name: p.name,
              domainId: p.domainId,
              categoryId: productCategory.get(id) ?? null,
              pictureUrl: p.pictureUrl,
              permalink: p.permalink,
              catalogCreatedAt: p.createdAt,
              firstSeen: day,
              lastSeen: day,
            })
            .onConflictDoNothing();
      } else if (!opts.dryRun) {
        await db.update(mlCatalogProducts).set({ lastSeen: day }).where(eq(mlCatalogProducts.id, id));
      }
      /** modo reduzido: grava o retrato só com preços */
      const savePrices = async () => {
        if (run.pricesUnavailable) return;
        prod ??= await getCatalogProduct(id);
        const snap = priceOnlySnapshot(id, day, prod);
        if (!snap) {
          run.noPrice++;
          if (!run.priceSnapshots && run.noPrice >= PRICE_PROBE_LIMIT && !run.pricesUnavailable) {
            run.pricesUnavailable = true;
            log(`${run.noPrice} produtos seguidos sem preço do vencedor: deixando de buscar preços nesta coleta (só ranking).`);
          }
          return;
        }
        if (!opts.dryRun)
          await db
            .insert(mlOfferSnapshots)
            .values(snap)
            .onConflictDoUpdate({
              target: [mlOfferSnapshots.productId, mlOfferSnapshots.day],
              set: {
                listingsCount: sql`excluded.listings_count`,
                sellersCount: sql`excluded.sellers_count`,
                priceMin: sql`excluded.price_min`,
                priceMedian: sql`excluded.price_median`,
                priceMax: sql`excluded.price_max`,
                fullCount: sql`excluded.full_count`,
                officialCount: sql`excluded.official_count`,
                freeShippingShare: sql`excluded.free_shipping_share`,
                premiumShare: sql`excluded.premium_share`,
                offers: sql`excluded.offers`,
              },
            });
        run.priceSnapshots++;
      };
      // circuit breaker: com o recurso bloqueado, não adianta insistir produto a produto
      if (run.offersBlocked) {
        await savePrices();
        return;
      }
      let po: ProductOffers;
      try {
        po = await getProductOffers(id);
        policyStreak = 0;
      } catch (err) {
        if (isPolicyAgentBlock(err)) {
          // chamadas que já estavam em andamento quando o breaker abriu só são descartadas
          if (!run.offersBlocked) {
            run.errors.push(`produto ${id}: ${err.message}`);
            if (++policyStreak >= OFFERS_BLOCK_THRESHOLD) {
              run.offersBlocked = OFFERS_BLOCK_MESSAGE;
              log(`${policyStreak} bloqueios seguidos (403 PolicyAgent): modo reduzido, só preços de GET /products/{id}.`);
            }
          }
          await savePrices();
          return;
        }
        throw err;
      }
      const { total, offers } = po;
      run.products++;
      const prices = offers.map((o) => o.price).sort((a, b) => a - b);
      const snap = {
        productId: id,
        day,
        listingsCount: total,
        sellersCount: new Set(offers.map((o) => o.sellerId).filter(Boolean)).size,
        priceMin: prices[0] ?? null,
        priceMedian: prices.length ? median(prices) : null,
        priceMax: prices.at(-1) ?? null,
        fullCount: offers.filter((o) => o.isFull).length,
        officialCount: offers.filter((o) => o.isOfficial).length,
        freeShippingShare: offers.length ? offers.filter((o) => o.freeShipping).length / offers.length : null,
        premiumShare: offers.length ? offers.filter((o) => o.listingType === "gold_pro").length / offers.length : null,
        offers: offers.map((o) => ({ s: o.sellerId, p: o.price, t: o.listingType, f: o.isFull, o: o.isOfficial })),
      };
      const s = sample.find((x) => x.id === id);
      if (s) Object.assign(s, { listings: total, priceMin: snap.priceMin });
      if (!opts.dryRun) {
        await db
          .insert(mlOfferSnapshots)
          .values(snap)
          .onConflictDoUpdate({
            target: [mlOfferSnapshots.productId, mlOfferSnapshots.day],
            set: {
              listingsCount: sql`excluded.listings_count`,
              sellersCount: sql`excluded.sellers_count`,
              priceMin: sql`excluded.price_min`,
              priceMedian: sql`excluded.price_median`,
              priceMax: sql`excluded.price_max`,
              fullCount: sql`excluded.full_count`,
              officialCount: sql`excluded.official_count`,
              freeShippingShare: sql`excluded.free_shipping_share`,
              premiumShare: sql`excluded.premium_share`,
              offers: sql`excluded.offers`,
            },
          });
        // categoria real do produto (a dos anúncios é a folha, mais precisa que a do ranking)
        const leaf = offers.find((o) => o.categoryId)?.categoryId;
        if (leaf) await db.update(mlCatalogProducts).set({ categoryId: leaf }).where(and(eq(mlCatalogProducts.id, id)));
      }
      run.snapshots++;
    } catch (err) {
      if (err instanceof MlError && err.status === 401) throw err;
      run.errors.push(`produto ${id}: ${(err as Error).message}`);
    }
    if (++done % 200 === 0) log(`${done}/${ids.length} produtos`);
  });
  if (opts.dryRun) run.sample = sample;
  return run;
}
