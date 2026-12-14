/** Every unit's size and dimension, against values worked out by hand from its definition. */
import { describe, expect, it } from "vitest";
import { DIM, DimensionError, type Dim, add, compare, div, fmt, fmtDelta, knownUnits, mul, q, sameDim, si, sub, to, toDelta } from "../src/units.ts";

// unit: [value in SI of 1 unit, dimension as powers of kg, m, s, K]
const TABLE: Record<string, [number, number[]]> = {
  "1": [1, [0, 0, 0, 0]],
  m: [1, [0, 1, 0, 0]],
  mm: [0.001, [0, 1, 0, 0]],
  ft: [0.3048, [0, 1, 0, 0]],
  in: [0.0254, [0, 1, 0, 0]],
  Pa: [1, [1, -1, -2, 0]],
  kPa: [1000, [1, -1, -2, 0]],
  MPa: [1_000_000, [1, -1, -2, 0]],
  bar: [100_000, [1, -1, -2, 0]],
  bara: [100_000, [1, -1, -2, 0]],
  psi: [6894.757293168, [1, -1, -2, 0]],
  psia: [6894.757293168, [1, -1, -2, 0]],
  barg: [201_325, [1, -1, -2, 0]],
  kPag: [102_325, [1, -1, -2, 0]],
  psig: [108_219.757293168, [1, -1, -2, 0]],
  "kg/m3": [1, [1, -3, 0, 0]],
  "m/s2": [1, [0, 1, -2, 0]],
  "m3/s": [1, [0, 3, -1, 0]],
  "m3/h": [0.000277777777778, [0, 3, -1, 0]],
  rpm: [0.0166666666667, [0, 0, -1, 0]],
  "1/s": [1, [0, 0, -1, 0]],
  K: [1, [0, 0, 0, 1]],
  degC: [274.15, [0, 0, 0, 1]],
  degF: [255.927777777778, [0, 0, 0, 1]],
  "1/K": [1, [0, 0, 0, -1]],
  "1/Pa": [1, [-1, 1, 2, 0]],
  "bar/K": [100_000, [1, -1, -2, -1]],
};

describe("the unit table", () => {
  it("has no unit this test does not cover", () => {
    expect(knownUnits().sort()).toEqual(Object.keys(TABLE).sort());
  });

  for (const [unit, [size, dim]] of Object.entries(TABLE)) {
    it(`1 ${unit} = ${size} in SI`, () => {
      const x = q(1, unit);
      expect(Math.abs(x.si / size - 1)).toBeLessThan(1e-11);
      expect([...x.dim]).toEqual(dim);
      expect(to(x, unit)).toBeCloseTo(1, 9);
    });
  }

  it("water freezes at 32 degF and boils at 212 degF", () => {
    expect(to(q(0, "degC"), "degF")).toBeCloseTo(32, 9);
    expect(to(q(212, "degF"), "degC")).toBeCloseTo(100, 9);
  });
});

describe("arithmetic", () => {
  it("adds, subtracts, multiplies and divides numbers and dimensions", () => {
    expect(add(q(3, "m"), q(2, "m"))).toEqual({ si: 5, dim: DIM.length });
    expect(sub(q(3, "m"), q(2, "m"))).toEqual({ si: 1, dim: DIM.length });
    expect(mul(q(3, "bar/K"), q(2, "K"))).toEqual({ si: 600_000, dim: DIM.pressure });
    expect(div(q(6, "bar"), q(2, "bar/K"))).toEqual({ si: 3, dim: DIM.temperature });
    expect(div(q(6, "m3/s"), q(2, "m"))).toEqual({ si: 3, dim: [0, 2, -1, 0] });
    expect(div(q(6, "kg/m3"), q(2, "m"))).toEqual({ si: 3, dim: [1, -4, 0, 0] });
  });

  it("a product adds all four powers, a quotient subtracts them; dimensions match only when all four do", () => {
    const a: Dim = [1, 2, 3, 4];
    const b: Dim = [5, 7, 11, 13];
    expect(mul(si(2, a), si(3, b))).toEqual({ si: 6, dim: [6, 9, 14, 17] });
    expect(div(si(6, a), si(3, b))).toEqual({ si: 2, dim: [-4, -5, -8, -9] });
    for (let bits = 0; bits < 16; bits++) {
      const other = a.map((p, i) => (bits & (1 << i) ? p + 1 : p)) as unknown as Dim;
      expect(sameDim(a, other), other.join()).toBe(bits === 0);
    }
  });

  it("compares", () => {
    expect([compare(q(1, "m"), q(2, "m")), compare(q(2, "m"), q(1, "m")), compare(q(1, "m"), q(1000, "mm"))]).toEqual([-1, 1, 0]);
  });

  it("a difference has no offset, and refuses another dimension", () => {
    expect(toDelta(q(1, "bar"), "barg")).toBe(1);
    expect(() => toDelta(q(1, "bar"), "m")).toThrow(DimensionError);
  });

  it("shows four decimals unless told otherwise", () => {
    expect([fmt(q(1, "barg"), "barg"), fmt(q(1, "barg"), "barg", 2)]).toEqual(["1.0000 barg", "1.00 barg"]);
    expect([fmtDelta(q(1, "bar"), "bar"), fmtDelta(q(1, "bar"), "bar", 2)]).toEqual(["1.0000 bar", "1.00 bar"]);
  });
});
