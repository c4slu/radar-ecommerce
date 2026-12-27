import { describe, expect, it } from "vitest";
import { linearSlope, median } from "./index";

describe("stats", () => {
  it("median", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
  it("linearSlope", () => {
    expect(linearSlope([0, 1, 2, 3].map((x) => ({ x, y: 10 - 2 * x })))).toBeCloseTo(-2);
  });
});

describe("parseLocaleNumber", () => {
  it("entende formato brasileiro e americano", async () => {
    const { parseLocaleNumber: p } = await import("./parse");
    expect(p("1.200")).toBe(1200);
    expect(p("1.200.000")).toBe(1200000);
    expect(p("1.234,56")).toBe(1234.56);
    expect(p("3,20")).toBe(3.2);
    expect(p("3.20")).toBe(3.2);
    expect(p("0.5")).toBe(0.5);
    expect(p("R$ 15")).toBe(15);
    expect(p("12,5%")).toBe(12.5);
    expect(p("-1.000")).toBe(-1000);
    expect(p("")).toBeUndefined();
    expect(p("abc")).toBeNaN();
  });
});
