import { notInArray, sql } from "drizzle-orm";
import { daysBetween, LISTING_RULES } from "@radar/core";
import { getDb, mlListings } from "@radar/db";
import { mlGet } from "./api";
import { getConnection, MlError } from "./auth";
import { mapLimit } from "./catalog";

/** Dia (YYYY-MM-DD) em Brasília de um instante ISO. */
const dayBrt = (iso: string | number | Date) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Limite de anúncios por sincronização (uma chamada de visitas por anúncio). */
const MAX_LISTINGS = 100;
const MAX_ORDER_PAGES = 20;
/** o ML guarda visitas por dia por no máximo 150 dias */
const MAX_VISIT_DAYS = 150;

interface MlItem {
  id: string;
  title: string;
  price?: number | null;
  status: string;
  available_quantity?: number;
  permalink?: string;
  thumbnail?: string;
  secure_thumbnail?: string;
  listing_type_id?: string;
  date_created?: string;
  pictures?: unknown[];
}

export interface MlOrder {
  status: string;
  date_created: string;
  order_items?: { item?: { id?: string }; quantity?: number; unit_price?: number; sale_fee?: number | null }[];
}

async function listItemIds(userId: number): Promise<{ ids: string[]; truncated: boolean }> {
  const ids = new Set<string>();
  let total = 0;
  for (const status of ["active", "paused"]) {
    const r = await mlGet<{ results?: string[]; paging?: { total?: number } }>(`/users/${userId}/items/search?status=${status}&limit=100`);
    total += r.paging?.total ?? r.results?.length ?? 0;
    for (const id of r.results ?? []) ids.add(id);
  }
  const all = [...ids];
  return { ids: all.slice(0, MAX_LISTINGS), truncated: total > MAX_LISTINGS };
}

async function getItems(ids: string[]): Promise<MlItem[]> {
  const fields = ["id", "title", "price", "status", "available_quantity", "permalink", "thumbnail", "secure_thumbnail", "listing_type_id", "date_created", "pictures"];
  const out: MlItem[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    try {
      const rows = await mlGet<{ body?: MlItem }[]>(`/items/bulk?ids=${chunk.join(",")}&attributes=${fields.map((f) => `body.${f}`).join(",")}`);
      const ok = rows.map((r) => r.body).filter((b): b is MlItem => !!b?.id && !!b.title);
      if (ok.length === chunk.length) {
        out.push(...ok);
        continue;
      }
    } catch (err) {
      if (err instanceof MlError && err.status === 401) throw err;
    }
    // consulta em lote indisponível ou incompleta: lê um a um
    out.push(...(await mapLimit(chunk, 4, (id) => mlGet<MlItem>(`/items/${id}`))));
  }
  return out;
}

/** Pedidos da conta desde `from`, do mais novo ao mais antigo. */
async function getOrders(userId: number, from: string): Promise<MlOrder[]> {
  const since = encodeURIComponent(`${from}T00:00:00.000-03:00`);
  const out: MlOrder[] = [];
  for (let page = 0; page < MAX_ORDER_PAGES; page++) {
    const r = await mlGet<{ results?: MlOrder[]; paging?: { total?: number } }>(
      `/orders/search?seller=${userId}&order.date_created.from=${since}&sort=date_desc&limit=50&offset=${page * 50}`,
    );
    out.push(...(r.results ?? []));
    if (!r.results?.length || out.length >= (r.paging?.total ?? 0)) return out;
  }
  throw new Error(`Mais de ${MAX_ORDER_PAGES * 50} pedidos no período: encurte o início dos lotes para sincronizar.`);
}

/** Visitas por dia; null se o ML não devolver. */
async function getVisits(itemId: string, from: string, today: string): Promise<Map<string, number> | null> {
  const last = Math.min(MAX_VISIT_DAYS, daysBetween(from, today) + 1);
  try {
    const r = await mlGet<{ results?: { date: string; total?: number }[] }>(`/items/${itemId}/visits/time_window?last=${last}&unit=day`);
    if (!r.results) return null;
    const byDay = new Map<string, number>();
    // a data vem como meia-noite UTC do próprio dia: usa a parte da data, sem converter fuso
    for (const x of r.results) {
      const d = x.date.slice(0, 10);
      if (d >= from) byDay.set(d, (byDay.get(d) ?? 0) + (x.total ?? 0));
    }
    return byDay;
  } catch (err) {
    if (err instanceof MlError && err.status === 401) throw err;
    return null;
  }
}

/** Soma os pedidos pagos de um anúncio a partir de `from`. A comissão (sale_fee) é tratada como valor por unidade. */
export function sumOrders(orders: MlOrder[], itemId: string, from: string) {
  const byDay = new Map<string, number>();
  let sold = 0;
  let revenue = 0;
  let fees = 0;
  let lastSaleOn: string | null = null;
  for (const o of orders) {
    if (o.status !== "paid") continue;
    const day = dayBrt(o.date_created);
    if (day < from) continue;
    for (const l of o.order_items ?? []) {
      if (l.item?.id !== itemId) continue;
      const q = l.quantity ?? 1;
      sold += q;
      revenue += (l.unit_price ?? 0) * q;
      fees += (l.sale_fee ?? 0) * q;
      byDay.set(day, (byDay.get(day) ?? 0) + q);
      if (!lastSaleOn || day > lastSaleOn) lastSaleOn = day;
    }
  }
  return { sold, revenue: Math.round(revenue * 100) / 100, fees: Math.round(fees * 100) / 100, lastSaleOn, byDay };
}

/**
 * Lê os anúncios ativos e pausados da conta, com visitas e pedidos, e grava em ml_listings.
 * Só leitura no Mercado Livre. Nunca altera o lote e os custos digitados no app.
 */
export async function syncListings(): Promise<{ count: number; withoutVisits: number; truncated: boolean }> {
  const conn = await getConnection();
  if (!conn.connected || !conn.userId) throw new Error("Mercado Livre não conectado: conecte em Ajustes.");
  const db = getDb();
  const today = dayBrt(Date.now());
  const { ids, truncated } = await listItemIds(conn.userId);
  const items = await getItems(ids);
  const known = new Map((await db.select({ id: mlListings.itemId, start: mlListings.lotStartedOn }).from(mlListings)).map((r) => [r.id, r.start]));

  // mede desde o início do lote; sem lote, os últimos 30 dias (ou desde a criação, se for mais novo)
  const windowStart = addDays(today, -LISTING_RULES.windowDays);
  const fromOf = (it: MlItem) => {
    const created = it.date_created ? dayBrt(it.date_created) : null;
    const start = known.get(it.id) ?? windowStart;
    return created && created > start ? created : start;
  };
  const oldest = items.reduce((a, it) => (fromOf(it) < a ? fromOf(it) : a), today);
  const orders = items.length ? await getOrders(conn.userId, oldest) : [];

  let withoutVisits = 0;
  const rows = await mapLimit(items, 4, async (it) => {
    const from = fromOf(it);
    const visits = await getVisits(it.id, from, today);
    if (!visits) withoutVisits++;
    const s = sumOrders(orders, it.id, from);
    const days = [...new Set([...(visits?.keys() ?? []), ...s.byDay.keys()])].sort();
    return {
      itemId: it.id,
      title: it.title,
      permalink: it.permalink ?? null,
      thumbnail: (it.secure_thumbnail ?? it.thumbnail)?.replace(/^http:/, "https:") ?? null,
      status: it.status,
      listingType: it.listing_type_id ?? null,
      price: it.price ?? null,
      available: it.available_quantity ?? 0,
      pictures: it.pictures?.length ?? null,
      createdOn: it.date_created ? dayBrt(it.date_created) : null,
      measuredFrom: from,
      visits: visits ? [...visits.values()].reduce((a, b) => a + b, 0) : null,
      sold: s.sold,
      revenue: s.revenue,
      fees: s.fees,
      lastSaleOn: s.lastSaleOn,
      daily: days.map((d) => ({ d, v: visits?.get(d) ?? 0, s: s.byDay.get(d) ?? 0 })),
      syncedAt: new Date(),
    };
  });

  await db.transaction(async (tx) => {
    for (const row of rows) {
      const { itemId: _id, ...set } = row;
      await tx.insert(mlListings).values(row).onConflictDoUpdate({ target: mlListings.itemId, set });
    }
    // sumiu de ativos e pausados: foi encerrado no ML (só dá para afirmar se a lista veio inteira)
    if (!truncated) await tx.update(mlListings).set({ status: "closed" }).where(ids.length ? notInArray(mlListings.itemId, ids) : sql`true`);
  });
  return { count: rows.length, withoutVisits, truncated };
}
