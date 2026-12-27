/**
 * Coleta de oportunidades no catálogo do ML.
 *   npm run collect:opportunities                 coleta diária (todas as categorias habilitadas)
 *   npm run collect:opportunities -- --sync       atualiza a árvore de categorias (semanal)
 *   npm run collect:opportunities -- --limit 5    só as 5 primeiras categorias (teste)
 *   npm run collect:opportunities -- --dry-run    lê do ML e mostra, sem gravar nada
 *   npm run collect:opportunities -- --probe      lê 5 produtos e imprime o formato cru de GET /products/{id} (diagnóstico)
 */
import { collectBestsellers, collectTrends, getCatalogProductRaw, getConnection, syncCategoryTree } from "@radar/ml";
import { getDb, mlCatalogProducts } from "@radar/db";
import { desc } from "drizzle-orm";
import { isDryRun, PartialJobError, runJob } from "./lib/job";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const sync = process.argv.includes("--sync");
const probe = process.argv.includes("--probe");
const limit = arg("--limit") ? Number(arg("--limit")) : undefined;

if (probe) {
  // diagnóstico rápido: não grava nada
  try {
    const conn = await getConnection();
    if (!conn.connected) throw new Error("Mercado Livre não conectado");
    const rows = await getDb().select({ id: mlCatalogProducts.id }).from(mlCatalogProducts).orderBy(desc(mlCatalogProducts.lastSeen)).limit(5);
    for (const { id } of rows) {
      const raw = await getCatalogProductRaw(id);
      const hot = Object.keys(raw).filter((k) => /price|buy_box|offer|seller|winner|item/i.test(k));
      console.log(`[probe] ${id} chaves: ${Object.keys(raw).join(", ")}`);
      for (const k of hot) console.log(`[probe] ${id} ${k} = ${JSON.stringify(raw[k]).slice(0, 700)}`);
    }
    if (!rows.length) console.log("[probe] nenhum produto em ml_catalog_products");
  } catch (err) {
    console.error("[probe] erro:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await getDb().$client.end();
  }
  process.exit(process.exitCode ?? 0);
}

await runJob(sync ? "sync-ml-categories" : "collect-opportunities", async () => {
  const conn = await getConnection();
  if (!conn.connected) throw new Error("Mercado Livre não conectado: conecte em Configurações no app.");
  if (sync) {
    if (isDryRun) throw new Error("--sync não tem dry-run");
    const n = await syncCategoryTree();
    console.log(`[categorias] ${n} categorias sincronizadas`);
    return n;
  }
  const started = Date.now();
  const r = await collectBestsellers({ limitCategories: limit, dryRun: isDryRun, log: (m) => console.log(`[oportunidades] ${m}`) });
  console.log(
    `[oportunidades] ${r.categories} categorias, ${r.ranks} posições, ${r.snapshots} produtos com ofertas, ${r.priceSnapshots} só com preços, ${r.noPrice} sem preço (${r.newProducts} novos) em ${Math.round((Date.now() - started) / 1000)}s`,
  );
  if (!isDryRun) {
    // termos em alta do ML (aparecem na página de oportunidades); falha aqui não derruba a coleta
    try {
      console.log(`[oportunidades] ${await collectTrends()} termos em alta`);
    } catch (err) {
      console.warn(`[oportunidades] tendências indisponíveis: ${(err as Error).message}`);
    }
  }
  if (r.sample) console.table(r.sample.map((s) => ({ produto: s.name.slice(0, 60), anuncios: s.listings, menor_preco: s.priceMin })));
  if (r.offersBlocked) {
    // ofertas bloqueadas pelo ML: o ranking (Embalo) já foi gravado, então a coleta é válida.
    // Só falha se nem o ranking veio.
    console.warn(`[oportunidades] ${r.offersBlocked}`);
    if (r.pricesUnavailable) console.warn("[oportunidades] sem preço do vencedor no GET /products/{id}: nota só com o Embalo.");
    if (r.errors.length) console.warn(`[oportunidades] ${r.errors.length} falhas, ex.: ${r.errors.slice(0, 5).join(" | ")}`);
    if (!r.ranks) throw new Error("Nenhuma posição de ranking foi coletada.");
    return r.ranks;
  }
  if (r.errors.length) {
    console.warn(`[oportunidades] ${r.errors.length} falhas, ex.: ${r.errors.slice(0, 3).join(" | ")}`);
    // falhas pontuais não derrubam a coleta; só se a maioria falhou
    if (r.errors.length > r.snapshots + r.priceSnapshots) throw new Error(`Muitas falhas: ${r.errors.slice(0, 5).join("\n")}`);
  }
  return r.snapshots + r.priceSnapshots;
});
