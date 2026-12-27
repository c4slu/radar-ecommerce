import { sql } from "drizzle-orm";
import { getDb, trendSignals } from "@radar/db";
import { getTrends } from "./api";
import { MlError } from "./auth";

/**
 * Tendências de busca do ML (geral), gravadas em trend_signals com value = posição
 * no ranking (1 = mais buscado). Roda junto com a coleta de oportunidades.
 */
export async function collectTrends(): Promise<number> {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  let list: Awaited<ReturnType<typeof getTrends>>;
  try {
    list = await getTrends();
  } catch (err) {
    if (err instanceof MlError && err.status === 404) return 0;
    throw err;
  }
  // o mesmo termo pode repetir: fica a melhor (menor) posição
  const best = new Map<string, typeof trendSignals.$inferInsert>();
  list.forEach((t, i) => {
    const term = t.keyword.toLowerCase();
    if (!best.has(term)) best.set(term, { term, source: "ml_trends", value: i + 1, day, meta: { category: "geral" } });
  });
  if (best.size) {
    await getDb()
      .insert(trendSignals)
      .values([...best.values()])
      .onConflictDoUpdate({
        target: [trendSignals.term, trendSignals.source, trendSignals.day],
        set: { value: sql`excluded.value`, meta: sql`excluded.meta` },
      });
  }
  return best.size;
}
