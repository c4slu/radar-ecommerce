import { calculateProfit } from "./calculator";

/**
 * Insights dos seus próprios anúncios: com visitas, vendas e custo, diz onde continuar comprando,
 * onde melhorar e onde parar.
 * Os limites ficam em LISTING_RULES; são regras de bolso, não vêm do Mercado Livre.
 */
export const LISTING_RULES = {
  /** sem lote informado, mede os últimos N dias */
  windowDays: 30,
  /** antes disso não dá para concluir nada */
  minDays: 7,
  /** prazo para mostrar a primeira venda */
  maxDaysWithoutSale: 14,
  /** com tantas visitas e nenhuma venda, o problema é o produto ou o preço */
  visitsToJudge: 100,
  /** abaixo disso, no fim do prazo, quase ninguém viu o anúncio */
  lowVisits: 50,
  /** vendas mínimas para confiar no ritmo */
  minSales: 3,
  /** margem mínima (lucro / preço) para recomprar */
  minMargin: 0.15,
  /** recomprar se o estoque inteiro acabaria neste prazo (dias) */
  repeatSelloutDays: 30,
  /** devagar demais: o estoque levaria mais que isso (dias) */
  slowSelloutDays: 60,
  /** a compra sugerida cobre este número de dias no ritmo atual... */
  coverageDays: 30,
  /** ...mas nunca passa de N vezes o lote anterior (protege o caixa de um pico de vendas) */
  maxLotGrowth: 3,
  /** conversão (vendas / visitas) considerada baixa */
  lowConversion: 0.01,
  minTitleLength: 40,
  minPictures: 5,
} as const;

export interface ListingInput {
  /** unidades do lote (ou vendidas + disponíveis, se o lote não foi informado) */
  quantity: number;
  /** custo por unidade com o frete da compra; null = não informado */
  unitCost: number | null;
  /** frete que você paga por venda */
  shippingPerUnit: number;
  /** embalagem e outros custos por venda */
  otherPerUnit: number;
  /** dias medidos */
  days: number;
  /** dias do início até a última venda (ritmo de um lote que já acabou) */
  daysToLastSale?: number | null;
  /** null = o ML não devolveu as visitas */
  visits: number | null;
  sold: number;
  /** soma de preço x quantidade dos pedidos pagos */
  revenue: number;
  /** soma das comissões desses pedidos */
  fees: number;
  /** preço atual (estima o lucro antes da primeira venda) */
  price: number | null;
  /** comissão estimada antes da primeira venda (fração) */
  estimatedFeePct?: number;
}

export type ListingVerdict = "comprar" | "melhorar" | "observar" | "parar";

export interface ListingResult {
  verdict: ListingVerdict;
  title: string;
  reason: string;
  /** lucro por unidade: real se já vendeu, senão estimado; null sem custo ou preço */
  unitProfit: number | null;
  estimated: boolean;
  /** lucro / preço médio */
  margin: number | null;
  /** vendas / visitas */
  conversion: number | null;
  perDay: number;
  remaining: number;
  /** dias para o lote inteiro acabar no ritmo atual; null sem vendas */
  selloutDays: number | null;
  /** lucro das unidades já vendidas; null sem custo */
  profit: number | null;
  /** compra sugerida (só quando o veredito é comprar) */
  suggestedQty: number | null;
}

const brl = (v: number) => `${v < 0 ? "-" : ""}R$ ${Math.abs(v).toFixed(2).replace(".", ",")}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function evaluateListing(i: ListingInput): ListingResult {
  const R = LISTING_RULES;
  const { sold, visits } = i;
  const days = Math.max(1, i.days);
  const remaining = Math.max(0, i.quantity - sold);
  const soldOut = sold > 0 && remaining === 0;
  const variable = i.shippingPerUnit + i.otherPerUnit;
  const profit = i.unitCost == null ? null : i.revenue - i.fees - (variable + i.unitCost) * sold;

  let unitProfit: number | null = null;
  let margin: number | null = null;
  if (i.unitCost != null && sold > 0) {
    unitProfit = profit! / sold;
    margin = i.revenue > 0 ? profit! / i.revenue : null;
  } else if (i.unitCost != null && i.price != null && i.price > 0) {
    const est = calculateProfit({
      price: i.price,
      cost: i.unitCost,
      feePct: i.estimatedFeePct ?? 0.115,
      shipping: i.shippingPerUnit,
      otherPerUnit: i.otherPerUnit,
    });
    unitProfit = est.profit;
    margin = est.margin;
  }

  // lote esgotado: o ritmo vai até a última venda, não até hoje
  const activeDays = soldOut && i.daysToLastSale != null ? Math.max(1, i.daysToLastSale) : days;
  const perDay = sold / activeDays;
  const selloutDays = perDay > 0 ? Math.ceil(i.quantity / perDay) : null;

  const out = (verdict: ListingVerdict, title: string, reason: string, suggestedQty: number | null = null): ListingResult => ({
    verdict,
    title,
    reason,
    unitProfit,
    estimated: sold === 0,
    margin,
    conversion: visits ? sold / visits : null,
    perDay,
    remaining,
    selloutDays,
    profit,
    suggestedQty,
  });

  if (unitProfit != null && unitProfit <= 0)
    return out("melhorar", "Não dá lucro", `${sold > 0 ? "Cada venda" : "No preço atual, cada venda"} deixa ${brl(unitProfit)}. Suba o preço ou negocie o custo antes de comprar mais.`);

  const sales = `${plural(sold, "venda", "vendas")} em ${plural(activeDays, "dia", "dias")}`;
  const fast = sold >= R.minSales && selloutDays != null && selloutDays <= R.repeatSelloutDays;
  if (fast && margin == null) return out("observar", "Vende bem, falta o custo", `${sales}. Informe o custo para saber se vale comprar mais.`);
  if (fast && margin! >= R.minMargin && (days >= R.minDays || soldOut)) {
    const qty = Math.max(1, Math.min(Math.round(perDay * R.coverageDays), i.quantity * R.maxLotGrowth));
    return out("comprar", soldOut ? "Acabou: compre de novo" : "Continue comprando", `${sales} com margem de ${pct(margin!)}.`, qty);
  }

  if (sold === 0) {
    if (visits == null) return out("observar", "Sem dados de visitas", `Nenhuma venda em ${plural(days, "dia", "dias")} e o Mercado Livre não devolveu as visitas.`);
    if (days >= R.maxDaysWithoutSale) {
      if (visits >= R.visitsToJudge) return out("parar", "Não compre mais", `${visits} visitas em ${days} dias e nenhuma venda. Baixe o preço para liquidar o estoque.`);
      if (visits < R.lowVisits) return out("melhorar", "Quase ninguém viu", `${visits === 0 ? "Nenhuma visita" : `Só ${plural(visits, "visita", "visitas")}`} em ${days} dias. Melhore o anúncio antes de culpar o produto.`);
      return out("melhorar", "Sem venda no prazo", `${visits} visitas em ${days} dias e nenhuma venda. Teste um preço menor.`);
    }
    if (days >= R.minDays && visits >= R.visitsToJudge)
      return out("melhorar", "Veem, mas não compram", `${visits} visitas e nenhuma venda. Compare preço, fotos e prazo com os concorrentes.`);
    return out("observar", "Cedo para decidir", `${plural(visits, "visita", "visitas")} em ${plural(days, "dia", "dias")}. Espere completar ${R.maxDaysWithoutSale} dias.`);
  }

  if (days < R.minDays && !soldOut) return out("observar", "Começou vendendo", `${sales}. Espere completar ${R.minDays} dias para decidir.`);
  if (margin != null && margin < R.minMargin) return out("melhorar", "Margem apertada", `Vende, mas sobra só ${pct(margin)} do preço. O mínimo para recomprar é ${pct(R.minMargin)}.`);
  if (selloutDays != null && selloutDays > R.slowSelloutDays) return out("melhorar", "Vende devagar", `Nesse ritmo o estoque leva ${selloutDays} dias para acabar. Não compre mais por enquanto.`);
  return out("observar", "Continue medindo", `${sales}. Para recomprar, faltam ${sold < R.minSales ? `pelo menos ${R.minSales} vendas` : "vendas mais rápidas"}.`);
}

/** O que dá para melhorar no anúncio em si, do mais urgente ao menos. */
export function listingTips(l: {
  status: string;
  available: number;
  title: string;
  pictures: number | null;
  visits: number | null;
  sold: number;
  days: number;
}): string[] {
  const R = LISTING_RULES;
  const tips: string[] = [];
  if (l.available === 0) tips.push("Está sem estoque no anúncio.");
  else if (l.status === "paused") tips.push("Está pausado com estoque: reative para vender.");
  if (l.sold > 0 && l.visits != null && l.visits >= R.visitsToJudge && l.sold / l.visits < R.lowConversion)
    tips.push("Muita visita para pouca venda: compare preço, frete e prazo com os concorrentes.");
  if (l.days >= R.minDays && l.visits != null && l.visits < R.lowVisits) tips.push("Poucas visitas: use no título as palavras que o comprador busca.");
  if (l.title.length < R.minTitleLength) tips.push(`Título curto (${l.title.length} letras): inclua tipo, medida, cor e uso.`);
  if (l.pictures != null && l.pictures < R.minPictures) tips.push(`Só ${plural(l.pictures, "foto", "fotos")}: chegue a ${R.minPictures}, com medidas e uso.`);
  return tips;
}

/** Dias corridos entre duas datas YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
