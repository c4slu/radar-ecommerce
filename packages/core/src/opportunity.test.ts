import { describe, expect, it } from "vitest";
import {
  computeGap,
  computeMomentum,
  computeNiche,
  NICHE_MIN_SIZE,
  scoreOpportunities,
  type OfferData,
  type OpportunityInput,
  type ScoreItem,
} from "./opportunity";

const steady = (position: number, days = 14) => Array.from({ length: days }, (_, day) => ({ day, position }));

const open: OfferData = {
  listings: 4,
  listingsWeekAgo: 4,
  fullShare: 0,
  officialShare: 0,
  priceMin: 40,
  priceMedian: 50,
  priceMax: 60,
  priceMedianWeekAgo: 50,
  topSellerShare: 0.25,
  offersRead: 4,
};

const crowded: OfferData = {
  listings: 80,
  listingsWeekAgo: 50,
  fullShare: 0.6,
  officialShare: 0.5,
  priceMin: 48,
  priceMedian: 50,
  priceMax: 55,
  priceMedianWeekAgo: 62,
  topSellerShare: 0.6,
  offersRead: 50,
};

const input = (over: Partial<OpportunityInput> = {}): OpportunityInput => ({
  position: 8,
  positionHistory: steady(8),
  daysInTop: 14,
  categoriesCount: 1,
  firstSeenDaysAgo: 60,
  enteredAfterStart: false,
  offers: open,
  ...over,
});

describe("Embalo", () => {
  it("quem sobe pontua mais que quem está parado na mesma posição", () => {
    const rising = computeMomentum(input({ position: 3, positionHistory: [12, 10, 8, 6, 5, 3].map((position, day) => ({ day, position })), daysInTop: 6 }));
    const parado = computeMomentum(input({ position: 3, positionHistory: steady(3) }));
    expect(rising.positionChange).toBe(9);
    expect(rising.score).toBeGreaterThan(parado.score + 20);
    expect(rising.badges.map((b) => b.text)).toContain("Subindo +9 posições");
  });

  it("quem cai pontua menos", () => {
    const falling = computeMomentum(input({ position: 12, positionHistory: [3, 5, 7, 9, 12].map((position, day) => ({ day, position })) }));
    expect(falling.positionChange).toBe(-9);
    expect(falling.score).toBeLessThan(computeMomentum(input({ position: 12, positionHistory: steady(12) })).score);
    expect(falling.badges.map((b) => b.text)).toContain("Caindo 9 posições");
  });

  it("entrada recente só vale se apareceu depois do início da coleta", () => {
    const recent = { firstSeenDaysAgo: 2, positionHistory: [{ day: 12, position: 9 }, { day: 13, position: 9 }], position: 9 };
    const novo = computeMomentum(input({ ...recent, enteredAfterStart: true }));
    expect(novo.isNew).toBe(true);
    expect(novo.score).toBeGreaterThanOrEqual(80);
    expect(novo.badges.map((b) => b.text)).toContain("Entrou esta semana");
    expect(computeMomentum(input({ ...recent, enteredAfterStart: false })).isNew).toBe(false);
  });

  it("sem histórico a nota fica perto do neutro e depende só da posição", () => {
    const r = computeMomentum(input({ position: 10, positionHistory: [{ day: 13, position: 10 }], daysInTop: 1 }));
    expect(r.hasHistory).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(50);
    expect(r.score).toBeLessThanOrEqual(65);
  });
});

describe("Brecha", () => {
  it("poucos vendedores, preço estável e folga de preço: brecha livre", () => {
    const g = computeGap(open);
    expect(g.label).toBe("livre");
    expect(g.score).toBeGreaterThanOrEqual(70);
    expect(g.badges.map((b) => b.text)).toEqual(expect.arrayContaining(["Brecha livre", "Só 4 anúncios", "Sem Full"]));
  });

  it("concorrência lotada, loja oficial e preço caindo: guerra de preço e nota baixa", () => {
    const g = computeGap(crowded);
    expect(g.label).toBe("guerra");
    expect(g.score).toBeLessThan(40);
    expect(g.priceChange).toBeCloseTo(-0.1935, 3);
    expect(g.badges.map((b) => b.text)).toEqual(expect.arrayContaining(["80 anúncios", "Loja oficial domina", "Concorrência +60% na semana"]));
  });

  it("um vendedor dominando derruba a concentração", () => {
    const dominado = computeGap({ ...open, topSellerShare: 0.9 });
    expect(dominado.parts.concentration!).toBeLessThan(computeGap(open).parts.concentration! - 40);
    expect(dominado.badges.map((b) => b.text)).toContain("Um vendedor domina");
  });

  it("sem histórico de preço fica neutro, sem inventar guerra", () => {
    const g = computeGap({ ...open, priceMedianWeekAgo: null });
    expect(g.priceChange).toBeNull();
    expect(g.parts.priceStability).toBe(60);
    expect(g.label).not.toBe("guerra");
  });

  it("concorrência crescendo na semana perde pontos de saturação", () => {
    expect(computeGap({ ...open, listings: 12, listingsWeekAgo: 6 }).parts.saturation!).toBeLessThan(computeGap({ ...open, listings: 12, listingsWeekAgo: 12 }).parts.saturation!);
  });
});

describe("Brecha e Nicho só com preços (ofertas bloqueadas)", () => {
  const priceOnly: OfferData = {
    listings: null,
    fullShare: 0,
    officialShare: 0,
    priceMin: 40,
    priceMedian: 50,
    priceMax: 60,
    priceMedianWeekAgo: 50,
    topSellerShare: null,
    offersRead: 0,
  };

  it("Brecha usa só estabilidade e folga de preço, sem inventar concentração nem saturação", () => {
    const g = computeGap(priceOnly);
    expect(g.reduced).toBe(true);
    expect(g.parts.concentration).toBeNull();
    expect(g.parts.saturation).toBeNull();
    // estabilidade 90 (preço parado) e folga 90 (mediana 20% acima do menor): (0,25*90 + 0,15*90) / 0,40 = 90
    expect(g.score).toBe(90);
    expect(g.badges.map((b) => b.text)).not.toEqual(expect.arrayContaining(["Sem Full"]));
  });

  it("preço caindo na semana ainda é guerra de preço, mesmo sem contagem de anúncios", () => {
    const g = computeGap({ ...priceOnly, priceMedian: 40, priceMedianWeekAgo: 50 });
    expect(g.label).toBe("guerra");
    expect(g.score).toBeLessThan(computeGap(priceOnly).score);
  });

  it("Nicho sem contagens usa só aderência de preço e movimento", () => {
    const m = (over = {}) => ({ listings: null, fullShare: 0, officialShare: 0, ticket: 60, moving: false, ...over });
    const n = computeNiche(Array.from({ length: 6 }, (_, i) => m({ moving: i < 3 })))!;
    expect(n.reduced).toBe(true);
    expect(n.parts.competition).toBeNull();
    // priceFit 100 e dinamismo 100 (50% se movendo): (0,3*100 + 0,25*100) / 0,55 = 100
    expect(n.score).toBe(100);
  });

  it("a nota final fica incompleta (reduced) mas usa os três indicadores com os pesos 20/40/40", () => {
    const items: ScoreItem[] = Array.from({ length: 6 }, (_, i) => ({ id: `P${i}`, categoryId: "MLB-A", input: input({ offers: priceOnly }) }));
    const r = scoreOpportunities(items).get("P0")!;
    expect(r.gap).not.toBeNull();
    expect(r.niche).not.toBeNull();
    expect(r.complete).toBe(false);
    expect(r.score).toBe(Math.round(0.2 * r.momentum.score + 0.4 * r.gap!.score + 0.4 * r.niche!.score));
  });
});

describe("Nicho", () => {
  const member = (over: Partial<Parameters<typeof computeNiche>[0][number]> = {}) => ({ listings: 4, fullShare: 0, officialShare: 0, ticket: 60, moving: false, ...over });

  it("nicho com poucos produtos não tem nota", () => {
    expect(computeNiche(Array.from({ length: NICHE_MIN_SIZE - 1 }, () => member()))).toBeNull();
  });

  it("nicho de poucos anúncios, preço na faixa e movimento pontua alto; lotado e caro pontua baixo", () => {
    const bom = computeNiche(Array.from({ length: 8 }, (_, i) => member({ moving: i < 4 })))!;
    const ruim = computeNiche(Array.from({ length: 8 }, () => member({ listings: 90, fullShare: 0.7, officialShare: 0.6, ticket: 900 })))!;
    expect(bom.score).toBeGreaterThanOrEqual(80);
    expect(ruim.score).toBeLessThan(35);
    expect(bom.size).toBe(8);
  });
});

describe("nota final (Embalo 20% + Brecha 40% + Nicho 40%)", () => {
  const catalog = (n: number, over: (i: number) => Partial<OpportunityInput> = () => ({})): ScoreItem[] =>
    Array.from({ length: n }, (_, i) => ({ id: `P${i}`, categoryId: "MLB-A", input: input(over(i)) }));

  it("com os três indicadores usa os pesos 20/40/40", () => {
    const res = scoreOpportunities(catalog(6));
    const r = res.get("P0")!;
    expect(r.complete).toBe(true);
    expect(r.score).toBe(Math.round(0.2 * r.momentum.score + 0.4 * r.gap!.score + 0.4 * r.niche!.score));
  });

  it("sem dados de ofertas a nota é só o Embalo e fica incompleta", () => {
    const res = scoreOpportunities(catalog(6, () => ({ offers: null })));
    const r = res.get("P0")!;
    expect(r.gap).toBeNull();
    expect(r.niche).toBeNull();
    expect(r.complete).toBe(false);
    expect(r.score).toBe(r.momentum.score);
  });

  it("nicho pequeno: Brecha e Embalo com os pesos reajustados (20/60 e 40/60)", () => {
    const r = scoreOpportunities(catalog(3)).get("P0")!;
    expect(r.niche).toBeNull();
    expect(r.score).toBe(Math.round((0.2 * r.momentum.score + 0.4 * r.gap!.score) / 0.6));
  });

  it("produto com brecha livre vence o de guerra de preço, mesmo com Embalo parecido", () => {
    const res = scoreOpportunities([
      ...catalog(5),
      { id: "GUERRA", categoryId: "MLB-A", input: input({ offers: crowded }) },
    ]);
    expect(res.get("P0")!.score).toBeGreaterThan(res.get("GUERRA")!.score + 25);
    expect(res.get("P0")!.level).toBe("forte");
    expect(res.get("GUERRA")!.level).toBe("fraca");
  });

  it("nichos diferentes não se misturam", () => {
    const res = scoreOpportunities([
      ...catalog(5),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `Q${i}`, categoryId: "MLB-B", input: input({ offers: crowded }) })),
    ]);
    expect(res.get("P0")!.niche!.score).toBeGreaterThan(res.get("Q0")!.niche!.score + 30);
  });
});
