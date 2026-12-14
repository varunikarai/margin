/** C2's helpers at the edges its vectors do not sit on. */
import { describe, expect, it } from "vitest";
import { estimateShutoffHead, exceedProbability, shutoffDischarge } from "../src/checks/c2-shutoff.ts";
import { EngineInputError } from "../src/index.ts";
import { q } from "../src/units.ts";

describe("exceedProbability", () => {
  const p = (pMax: number, rise: number, limit: number, tol?: number) => exceedProbability(q(pMax, "bar"), q(rise, "bar"), q(limit, "bar"), tol);

  it("is 1/2 at the limit and reaches 0 and 1 at the edges of the tolerance", () => {
    expect(p(10, 10, 10)).toBe(0.5);
    expect(p(10, 10, 11)).toBeCloseTo(0, 12);
    expect(p(10, 10, 9)).toBeCloseTo(1, 12);
    expect(p(10, 10, 10.5)).toBeCloseTo(0.25, 12);
    expect(p(10, 10, 12)).toBe(0);
    expect(p(10, 10, 5)).toBe(1);
    expect(p(10, 10, 10.5, 0.2)).toBeCloseTo(0.375, 12);
  });

  it("with no pump rise is 1 at or above the limit and 0 below it", () => {
    expect(p(10, 0, 10)).toBe(1);
    expect(p(10.1, 0, 10)).toBe(1);
    expect(p(9.9, 0, 10)).toBe(0);
    expect(exceedProbability(q(10, "bar"), q(0, "bar"), q(1_000_000.5, "Pa"))).toBe(0);
    // A rise of half a pascal is still a rise.
    expect(exceedProbability(q(10, "bar"), q(0.5, "Pa"), q(10, "bar"))).toBe(0.5);
  });

  it("refuses a tolerance of zero or less", () => {
    for (const tol of [0, -0.1, Number.NaN]) expect(() => p(10, 10, 10, tol)).toThrow(EngineInputError);
  });
});

describe("shutoffDischarge refuses what no plant has, and accepts the edges it can", () => {
  const run = (ps: number, rho: number, g: number, h0: number) =>
    shutoffDischarge({ suctionMax: q(ps, "Pa"), density: q(rho, "kg/m3"), g: q(g, "m/s2"), shutoffHead: q(h0, "m") }).si;

  it("p = p_s + rho g H0", () => {
    expect(run(1000, 850, 9.81, 10)).toBeCloseTo(1000 + 850 * 9.81 * 10, 6);
    expect(run(0, 0.5, 0.5, 0)).toBe(0); // full vacuum, a head of zero, small positive density and g
  });

  it("below absolute zero, a density or g of zero or less, a negative head", () => {
    for (const bad of [[-0.5, 850, 9.81, 10], [1000, 0, 9.81, 10], [1000, -1, 9.81, 10], [1000, 850, 0, 10], [1000, 850, -1, 10], [1000, 850, 9.81, -0.5]] as [number, number, number, number][]) {
      expect(() => run(...bad), bad.join()).toThrow(EngineInputError);
    }
    expect(() => shutoffDischarge({ suctionMax: q(1, "m"), density: q(850, "kg/m3"), g: q(9.81, "m/s2"), shutoffHead: q(1, "m") })).toThrow("suction must be a pressure");
  });
});

describe("estimateShutoffHead", () => {
  const h = (h0: number, dRef: number, dNew: number, nRef?: number, nNew?: number) =>
    estimateShutoffHead(q(h0, "m"), q(dRef, "mm"), q(dNew, "mm"), nRef === undefined ? undefined : q(nRef, "rpm"), nNew === undefined ? undefined : q(nNew, "rpm")).si;

  it("scales with the square of diameter and of speed, speed only when both are known", () => {
    expect(h(95, 240, 480)).toBeCloseTo(380, 9);
    expect(h(95, 240, 240, 1500, 3000)).toBeCloseTo(380, 9);
    expect(h(95, 240, 240, 1500)).toBeCloseTo(95, 9);
    expect(h(95, 240, 240, undefined, 3000)).toBeCloseTo(95, 9);
    expect(h(95, 240, 240, 30, 60)).toBeCloseTo(380, 9); // under one turn a second
    expect(h(0, 240, 260)).toBe(0);
  });

  it("refuses a diameter or speed of zero or less, and a negative head", () => {
    for (const bad of [[95, 0, 240], [95, 240, 0], [95, -240, 240], [95, 240, -1], [-0.5, 240, 240], [95, 240, 240, 0, 3000], [95, 240, 240, 3000, 0], [95, 240, 240, -1, 3000]] as const) {
      expect(() => h(...(bad as unknown as Parameters<typeof h>)), bad.join()).toThrow(EngineInputError);
    }
  });
});
