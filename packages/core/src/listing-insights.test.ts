import { describe, expect, it } from "vitest";
import { daysBetween, evaluateListing, listingTips, type ListingInput } from "./listing-insights";

const t = (o: Partial<ListingInput> = {}): ListingInput => ({
  quantity: 10, unitCost: 12, shippingPerUnit: 0, otherPerUnit: 1, days: 10, visits: 80, sold: 0, revenue: 0, fees: 0, price: 30, ...o,
});
/** n vendas a R$ 30 com 11,5% de comissão */
const sales = (n: number) => ({ sold: n, revenue: 30 * n, fees: 3.45 * n });

describe("insights dos anúncios", () => {
  it("calcula lucro real, conversão e ritmo a partir dos pedidos", () => {
    const r = evaluateListing(t({ ...sales(5), visits: 100 }));
    expect(r.unitProfit).toBeCloseTo(13.55, 2); // 30 - 3,45 - 1 - 12
    expect(r.profit).toBeCloseTo(67.75, 2);
    expect(r.conversion).toBeCloseTo(0.05);
    expect(r.selloutDays).toBe(20);
    expect(r.estimated).toBe(false);
  });
  it("vende rápido com margem: comprar, com quantidade para 30 dias", () => {
    const r = evaluateListing(t(sales(5)));
    expect(r.verdict).toBe("comprar");
    expect(r.suggestedQty).toBe(15);
  });
  it("lote esgotado usa o ritmo até a última venda", () => {
    const r = evaluateListing(t({ ...sales(10), days: 40, daysToLastSale: 10 }));
    expect(r.title).toBe("Acabou: compre de novo");
    expect(r.suggestedQty).toBe(30);
  });
  it("a sugestão nunca passa de 3x o lote, mesmo com pico de vendas", () => {
    expect(evaluateListing(t({ ...sales(4), quantity: 4, days: 2, daysToLastSale: 1 })).suggestedQty).toBe(12);
  });
  it("vender só 1 unidade de um lote de 1 não basta para recomprar", () => {
    expect(evaluateListing(t({ ...sales(1), quantity: 1, daysToLastSale: 1 })).verdict).toBe("observar");
  });
  it("sem custo não recomenda compra", () => {
    const r = evaluateListing(t({ ...sales(5), unitCost: null }));
    expect(r.verdict).toBe("observar");
    expect(r.title).toBe("Vende bem, falta o custo");
    expect(r.profit).toBeNull();
  });
  it("prejuízo por venda nunca é comprar", () => {
    const r = evaluateListing(t({ ...sales(9), unitCost: 28 }));
    expect(r.title).toBe("Não dá lucro");
    expect(r.reason).toContain("-R$ 2,45");
  });
  it("antes da primeira venda o lucro é estimado pelo preço", () => {
    const r = evaluateListing(t({ days: 3, visits: 10 }));
    expect(r.estimated).toBe(true);
    expect(r.unitProfit).toBeCloseTo(13.55, 2);
    expect(r.verdict).toBe("observar");
  });
  it("sem venda no prazo: para com muitas visitas, melhora com poucas", () => {
    expect(evaluateListing(t({ days: 15, visits: 150 })).verdict).toBe("parar");
    expect(evaluateListing(t({ days: 15, visits: 20 })).title).toBe("Quase ninguém viu");
    expect(evaluateListing(t({ days: 15, visits: 70 })).verdict).toBe("melhorar");
    expect(evaluateListing(t({ days: 15, visits: null })).verdict).toBe("observar");
  });
  it("margem baixa e venda lenta pedem melhoria", () => {
    expect(evaluateListing(t({ ...sales(5), unitCost: 22 })).title).toBe("Margem apertada");
    expect(evaluateListing(t(sales(1))).title).toBe("Vende devagar");
  });
});

describe("dicas do anúncio", () => {
  const ok = { status: "active", available: 5, title: "Pisca Pisca Solar 100 Leds 12m Luz Branca Quente Jardim", pictures: 7, visits: 200, sold: 8, days: 20 };
  it("anúncio completo não gera dica", () => expect(listingTips(ok)).toEqual([]));
  it("aponta pausa, conversão baixa, título curto e poucas fotos", () => {
    expect(listingTips({ ...ok, status: "paused", title: "Pisca solar", pictures: 1, sold: 1 })).toHaveLength(4);
  });
  it("conta dias na virada do ano", () => expect(daysBetween("2026-12-27", "2027-01-03")).toBe(7));
});
