import { clamp, linearSlope, mean, median, piecewise } from "./stats";

/**
 * Score de oportunidade de revenda (0–100, MAIOR = MELHOR) para um produto de catálogo do ML,
 * com três indicadores (o ML não informa quantidade vendida; a demanda vem do ranking de mais vendidos):
 *
 *   Embalo (20%)  está ganhando posição no ranking? (entrou agora, subiu, vem acelerando)
 *   Brecha (40%)  dá para entrar na concorrência? (vendedores, preço estável, folga de preço, saturação)
 *   Nicho  (40%)  a categoria compensa? (concorrência média, preços na sua faixa, movimento do ranking)
 *
 * Brecha e Nicho dependem dos dados de ofertas. Há três situações:
 *   completo   contagem de anúncios/vendedores + preços (endpoint de ofertas liberado)
 *   só preços  o ML bloqueou a lista de ofertas; vêm só preço do vencedor e faixa de preço (`listings = null`).
 *              Brecha e Nicho usam só os sinais de preço, com os pesos reajustados (`reduced = true`)
 *   sem dados  o indicador fica null e a nota usa só os que existem (`complete = false`)
 */

/** Dados de ofertas de um produto de catálogo (retrato mais recente). */
export interface OfferData {
  /** total de anúncios do produto no catálogo; null = só temos preços (ofertas bloqueadas pelo ML) */
  listings: number | null;
  /** anúncios há ~7 dias (para medir crescimento da concorrência) */
  listingsWeekAgo?: number | null;
  /** fração das ofertas lidas que são Full / loja oficial */
  fullShare: number;
  officialShare: number;
  priceMin: number | null;
  priceMedian: number | null;
  priceMax: number | null;
  /** mediana de preço há ~7 dias */
  priceMedianWeekAgo?: number | null;
  /** fração das ofertas lidas que pertence ao maior vendedor (null se não houver ofertas lidas) */
  topSellerShare?: number | null;
  /** quantas ofertas foram lidas (até 50) */
  offersRead: number;
}

export interface OpportunityInput {
  /** melhor posição de hoje entre as categorias em que aparece (1..20) */
  position: number;
  /** posições diárias nos últimos 14 dias (mais antiga -> mais recente), só dos dias em que apareceu */
  positionHistory: { day: number; position: number }[];
  /** em quantos dos últimos 14 dias apareceu no top 20 */
  daysInTop: number;
  /** em quantas categorias aparece hoje */
  categoriesCount: number;
  /** dias desde a primeira aparição no ranking */
  firstSeenDaysAgo?: number | null;
  /** o produto apareceu depois do início da coleta (senão "novo" só reflete a data em que o app começou a coletar) */
  enteredAfterStart?: boolean;
  /** idade do produto no catálogo, em dias */
  catalogAgeDays?: number | null;
  /** null/undefined = sem dados de ofertas */
  offers?: OfferData | null;
}

export interface OpportunityPrefs {
  priceMinPref: number;
  priceMaxPref: number;
  weights: { momentum: number; gap: number; niche: number };
}

export const DEFAULT_OPPORTUNITY_PREFS: OpportunityPrefs = {
  priceMinPref: 30,
  priceMaxPref: 300,
  weights: { momentum: 0.2, gap: 0.4, niche: 0.4 },
};

/** Nichos com menos produtos que isso (com ofertas) não têm nota confiável. */
export const NICHE_MIN_SIZE = 5;

export type OpportunityLevel = "forte" | "boa" | "fraca";
export type BadgeTone = "green" | "amber" | "red" | "blue";
export interface OpportunityBadge {
  text: string;
  tone: BadgeTone;
}

// ---------------------------------------------------------------- Embalo

export interface MomentumResult {
  score: number;
  /** variação de posição no histórico: positivo = subiu (melhorou) */
  positionChange: number;
  /** entrou no ranking nos últimos 7 dias */
  isNew: boolean;
  /** tem pelo menos 3 dias de histórico (senão a nota é quase neutra) */
  hasHistory: boolean;
  badges: OpportunityBadge[];
}

export function computeMomentum(i: OpportunityInput): MomentumResult {
  const badges: OpportunityBadge[] = [];
  const hist = i.positionHistory;
  const hasHistory = hist.length >= 3;
  const positionChange = hist.length >= 2 ? hist[0]!.position - i.position : 0;
  // slope em posições/dia; negativo = o número da posição cai = subindo no ranking
  const slope = hasHistory ? linearSlope(hist.map((h) => ({ x: h.day, y: h.position }))) : 0;

  const jump = hist.length >= 2 ? clamp(50 + positionChange * 8) : 50;
  const trend = clamp(50 - slope * 25);
  const level = piecewise(i.position, [
    [1, 100],
    [5, 85],
    [10, 70],
    [20, 50],
  ]);
  const isNew = !!i.enteredAfterStart && i.firstSeenDaysAgo != null && i.firstSeenDaysAgo <= 7;

  let score = jump * 0.45 + trend * 0.35 + level * 0.2;
  if (isNew) score = Math.max(score, 80);

  if (isNew) badges.push({ text: "Entrou esta semana", tone: "green" });
  if (positionChange >= 3) badges.push({ text: `Subindo +${positionChange} posições`, tone: "green" });
  else if (positionChange <= -3) badges.push({ text: `Caindo ${Math.abs(positionChange)} posições`, tone: "amber" });
  if (i.position <= 5) badges.push({ text: `Top ${i.position} da categoria`, tone: "green" });
  if (i.daysInTop >= 12) badges.push({ text: "Constante no top", tone: "blue" });

  return { score: Math.round(clamp(score)), positionChange, isNew, hasHistory, badges };
}

// ---------------------------------------------------------------- Brecha

export type GapLabel = "livre" | "disputado" | "guerra";

export interface GapResult {
  score: number;
  label: GapLabel;
  /** variação da mediana de preço na semana (fração); null sem histórico */
  priceChange: number | null;
  /** nota só com os sinais de preço (sem contagem de anúncios e vendedores) */
  reduced: boolean;
  /** cada sinal vai de 0 a 100; null = sem dado para calcular */
  parts: { concentration: number | null; priceStability: number; priceSlack: number; saturation: number | null };
  badges: OpportunityBadge[];
}

/** Anúncios -> nota (poucos anúncios = alta). */
const listingsScore = (n: number) =>
  piecewise(Math.log10(Math.max(1, n)), [
    [Math.log10(3), 100],
    [Math.log10(10), 60],
    [Math.log10(30), 15],
    [Math.log10(100), 0],
  ]);

export function computeGap(o: OfferData): GapResult {
  const badges: OpportunityBadge[] = [];
  const listings = o.listings;

  // Concentração: um vendedor (ou loja oficial / Full) dominando os anúncios
  const top = o.topSellerShare;
  const known = listings != null && top != null && o.offersRead >= 3;
  const concentration = listings == null ? null : known ? clamp(100 - top * 80 - o.officialShare * 60 - o.fullShare * 30) : clamp(75 - o.officialShare * 40 - o.fullShare * 15);

  // Estabilidade do preço: queda da mediana na semana indica guerra de preço
  const priceChange =
    o.priceMedian != null && o.priceMedianWeekAgo != null && o.priceMedianWeekAgo > 0
      ? (o.priceMedian - o.priceMedianWeekAgo) / o.priceMedianWeekAgo
      : null;
  const priceStability =
    priceChange == null
      ? 60
      : piecewise(priceChange, [
          [-0.25, 0],
          [-0.15, 30],
          [-0.05, 70],
          [0, 90],
          [0.05, 100],
        ]);

  // Folga de preço: distância entre o menor preço e a mediana (espaço para entrar sem ser o mais barato)
  const slack = o.priceMedian != null && o.priceMin != null && o.priceMedian > 0 ? (o.priceMedian - o.priceMin) / o.priceMedian : null;
  const priceSlack =
    slack == null
      ? 50
      : piecewise(slack, [
          [0, 20],
          [0.1, 60],
          [0.2, 90],
          [0.35, 100],
          [0.6, 70],
        ]);

  // Saturação: quantos anúncios já existem e se a concorrência está crescendo
  const growth = listings != null && o.listingsWeekAgo && o.listingsWeekAgo > 0 ? (listings - o.listingsWeekAgo) / o.listingsWeekAgo : 0;
  const growthScore = piecewise(growth, [
    [0, 100],
    [0.1, 80],
    [0.3, 40],
    [0.6, 0],
  ]);
  const saturation = listings == null ? null : clamp(listingsScore(listings) * 0.6 + growthScore * 0.4);

  // média ponderada dos sinais disponíveis (sem contagem de anúncios sobram só os dois de preço)
  const sig = [
    { w: 0.3, v: concentration },
    { w: 0.25, v: priceStability },
    { w: 0.15, v: priceSlack },
    { w: 0.3, v: saturation },
  ].filter((x): x is { w: number; v: number } => x.v != null);
  const score = Math.round(sig.reduce((a, x) => a + x.w * x.v, 0) / sig.reduce((a, x) => a + x.w, 0));
  const reduced = listings == null;
  const label: GapLabel = priceChange != null && priceChange <= -0.1 ? "guerra" : score >= 70 ? "livre" : "disputado";

  if (label === "guerra") badges.push({ text: `Guerra de preço (${Math.round(priceChange! * 100)}% na semana)`, tone: "red" });
  else if (label === "livre") badges.push({ text: "Brecha livre", tone: "green" });
  else badges.push({ text: "Disputado", tone: "amber" });
  if (listings != null) {
    if (listings <= 5) badges.push({ text: listings === 1 ? "Só 1 anúncio" : `Só ${listings} anúncios`, tone: "green" });
    else if (listings >= 30) badges.push({ text: `${listings} anúncios`, tone: "red" });
    if (o.fullShare === 0 && listings > 0) badges.push({ text: "Sem Full", tone: "blue" });
    if (o.officialShare >= 0.5) badges.push({ text: "Loja oficial domina", tone: "amber" });
    else if (known && top >= 0.5) badges.push({ text: "Um vendedor domina", tone: "amber" });
    if (growth >= 0.3) badges.push({ text: `Concorrência +${Math.round(growth * 100)}% na semana`, tone: "amber" });
  }

  return {
    score,
    label,
    priceChange,
    reduced,
    parts: {
      concentration: concentration == null ? null : Math.round(concentration),
      priceStability: Math.round(priceStability),
      priceSlack: Math.round(priceSlack),
      saturation: saturation == null ? null : Math.round(saturation),
    },
    badges,
  };
}

// ---------------------------------------------------------------- Nicho

export interface NicheMember {
  /** null = sem contagem de anúncios (só preços) */
  listings: number | null;
  fullShare: number;
  officialShare: number;
  /** preço típico (mediana, senão o menor) */
  ticket: number | null;
  /** subiu no ranking ou entrou na semana */
  moving: boolean;
}

export interface NicheResult {
  score: number;
  /** produtos do nicho com dados de ofertas */
  size: number;
  /** nota sem o sinal de concorrência (faltam contagens de anúncios nos produtos do nicho) */
  reduced: boolean;
  parts: { competition: number | null; priceFit: number; dynamism: number };
}

/** Nota do nicho (categoria) a partir dos produtos que aparecem nele; null se tiver poucos produtos. */
export function computeNiche(members: NicheMember[], prefs: Pick<OpportunityPrefs, "priceMinPref" | "priceMaxPref"> = DEFAULT_OPPORTUNITY_PREFS): NicheResult | null {
  const size = members.length;
  if (size < NICHE_MIN_SIZE) return null;

  // Concorrência do nicho: anúncios típicos por produto + peso de Full e lojas oficiais.
  // Só entra se pelo menos NICHE_MIN_SIZE produtos têm contagem de anúncios.
  const counted = members.filter((m) => m.listings != null);
  const competition =
    counted.length >= NICHE_MIN_SIZE
      ? clamp(
          listingsScore(median(counted.map((m) => m.listings!))) - mean(counted.map((m) => m.fullShare)) * 20 - mean(counted.map((m) => m.officialShare)) * 20,
        )
      : null;
  // Aderência de preço: quantos produtos do nicho estão na sua faixa (Configurações)
  const inRange = members.filter((m) => m.ticket != null && m.ticket >= prefs.priceMinPref && m.ticket <= prefs.priceMaxPref).length / size;
  const priceFit = inRange * 100;
  // Movimento: parcela do nicho que está subindo ou entrou há pouco (o ML não dá vendas; este é o sinal de demanda viva)
  const moving = members.filter((m) => m.moving).length / size;
  const dynamism = piecewise(moving, [
    [0, 30],
    [0.2, 70],
    [0.4, 100],
  ]);

  const sig = [
    { w: 0.45, v: competition },
    { w: 0.3, v: priceFit },
    { w: 0.25, v: dynamism },
  ].filter((x): x is { w: number; v: number } => x.v != null);
  return {
    score: Math.round(sig.reduce((a, x) => a + x.w * x.v, 0) / sig.reduce((a, x) => a + x.w, 0)),
    size,
    reduced: competition == null,
    parts: { competition: competition == null ? null : Math.round(competition), priceFit: Math.round(priceFit), dynamism: Math.round(dynamism) },
  };
}

// ---------------------------------------------------------------- Nota final

export interface OpportunityResult {
  /** média ponderada dos indicadores disponíveis (pesos 20/40/40 quando os três existem) */
  score: number;
  level: OpportunityLevel;
  /** os três indicadores existem e com todos os sinais (contagem de anúncios incluída) */
  complete: boolean;
  momentum: MomentumResult;
  gap: GapResult | null;
  niche: NicheResult | null;
  /** variação de posição: positivo = subiu */
  positionChange: number;
  badges: OpportunityBadge[];
}

export interface ScoreItem {
  id: string;
  /** categoria (nicho) em que o produto é avaliado */
  categoryId: string;
  input: OpportunityInput;
}

const levelOf = (score: number): OpportunityLevel => (score >= 70 ? "forte" : score >= 50 ? "boa" : "fraca");

/** Pontua todos os produtos de uma vez (o Nicho depende dos demais produtos da mesma categoria). */
export function scoreOpportunities(items: ScoreItem[], prefs: OpportunityPrefs = DEFAULT_OPPORTUNITY_PREFS): Map<string, OpportunityResult> {
  const momentum = new Map(items.map((it) => [it.id, computeMomentum(it.input)]));
  const gap = new Map<string, GapResult>();
  const byNiche = new Map<string, NicheMember[]>();
  for (const it of items) {
    const o = it.input.offers;
    if (!o) continue;
    gap.set(it.id, computeGap(o));
    const m = momentum.get(it.id)!;
    const list = byNiche.get(it.categoryId) ?? [];
    list.push({
      listings: o.listings,
      fullShare: o.fullShare,
      officialShare: o.officialShare,
      ticket: o.priceMedian ?? o.priceMin,
      moving: m.positionChange >= 2 || m.isNew,
    });
    byNiche.set(it.categoryId, list);
  }
  const niches = new Map<string, NicheResult | null>();
  for (const [cat, members] of byNiche) niches.set(cat, computeNiche(members, prefs));

  const out = new Map<string, OpportunityResult>();
  for (const it of items) {
    const m = momentum.get(it.id)!;
    const g = gap.get(it.id) ?? null;
    const n = niches.get(it.categoryId) ?? null;
    const parts = [
      { w: prefs.weights.momentum, s: m.score },
      ...(g ? [{ w: prefs.weights.gap, s: g.score }] : []),
      ...(n ? [{ w: prefs.weights.niche, s: n.score }] : []),
    ];
    const totalW = parts.reduce((a, p) => a + p.w, 0) || 1;
    const score = Math.round(parts.reduce((a, p) => a + p.w * p.s, 0) / totalW);

    const badges = [...m.badges, ...(g?.badges ?? [])];
    if (n && n.score >= 70) badges.push({ text: "Nicho aquecido", tone: "blue" });
    else if (n && n.score < 40) badges.push({ text: "Nicho concorrido", tone: "amber" });
    if (it.input.catalogAgeDays != null && it.input.catalogAgeDays <= 90) badges.push({ text: "Novo no catálogo", tone: "blue" });

    out.set(it.id, { score, level: levelOf(score), complete: !!g && !!n && !g.reduced && !n.reduced, momentum: m, gap: g, niche: n, positionChange: m.positionChange, badges });
  }
  return out;
}
