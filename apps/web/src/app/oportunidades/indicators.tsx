import type { OpportunityResult } from "@radar/core";

/** Nomes, pesos e perguntas dos 3 indicadores. Para renomear, mude só aqui. */
export const INDICATORS = {
  momentum: { name: "Embalo", weight: 20, question: "Está ganhando posição?" },
  gap: { name: "Brecha", weight: 40, question: "Dá para entrar na concorrência?" },
  niche: { name: "Nicho", weight: 40, question: "A categoria compensa?" },
} as const;

type Key = keyof typeof INDICATORS;

const tone = (v: number) => (v >= 70 ? "bg-emerald-500" : v >= 45 ? "bg-amber-500" : "bg-red-500");

function values(r: OpportunityResult): Record<Key, number | null> {
  return { momentum: r.momentum.score, gap: r.gap?.score ?? null, niche: r.niche?.score ?? null };
}

/** Barras dos 3 indicadores. `compact` = versão do card da lista. */
export function Indicators({ result, compact }: { result: OpportunityResult; compact?: boolean }) {
  const v = values(result);
  return (
    <div className={compact ? "grid grid-cols-3 gap-2" : "flex flex-wrap gap-6"}>
      {(Object.keys(INDICATORS) as Key[]).map((k) => {
        const ind = INDICATORS[k];
        const val = v[k];
        return (
          <div key={k} className={compact ? "min-w-0" : "min-w-32"} title={`${ind.question} (peso ${ind.weight}%)`}>
            <div className="flex items-baseline justify-between gap-1 text-xs text-zinc-500">
              <span className="truncate">
                {ind.name} <span className="text-zinc-400">{ind.weight}%</span>
              </span>
              <span className="font-medium text-zinc-700 dark:text-zinc-300">{val ?? "–"}</span>
            </div>
            <div className={`mt-1 h-1.5 rounded bg-zinc-100 dark:bg-zinc-800 ${compact ? "w-full" : "w-32"}`}>
              {val != null && <div className={`h-1.5 rounded ${tone(val)}`} style={{ width: `${val}%` }} />}
            </div>
            {!compact && <div className="mt-1 text-xs text-zinc-400">{ind.question}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** Aviso quando a nota usa só parte dos dados (sem ofertas, nicho pequeno ou só preços). */
export function IncompleteNote({ result }: { result: OpportunityResult }) {
  if (result.complete) return null;
  const missing = [!result.gap && INDICATORS.gap.name, !result.niche && INDICATORS.niche.name].filter(Boolean).join(" e ");
  const text = missing
    ? `Nota parcial: sem dados para ${missing}; os pesos dos demais foram reajustados.`
    : `${INDICATORS.gap.name} e ${INDICATORS.niche.name} usam só preços: o ML não libera a contagem de anúncios e vendedores.`;
  return <p className="text-xs text-amber-600 dark:text-amber-400">{text}</p>;
}
