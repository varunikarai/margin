import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ATM_PA, DimensionError, UnitError, add, compare, mul, q, to, toDelta } from "../src/units.ts";

describe("units", () => {
  it("barg = bara - 1.01325", () => {
    expect(to(q(10, "barg"), "bara")).toBeCloseTo(11.01325, 12);
    expect(q(0, "barg").si).toBe(ATM_PA);
  });

  it("round-trips every pressure unit to 1e-9", () => {
    const units = ["Pa", "kPa", "MPa", "bar", "bara", "barg", "kPag", "psi", "psia", "psig"];
    fc.assert(
      fc.property(fc.double({ min: 0, max: 500, noNaN: true }), fc.constantFrom(...units), fc.constantFrom(...units), (v, a, b) => {
        const back = to(q(to(q(v, a), b), b), a);
        return Math.abs(back - v) <= 1e-9 * Math.max(1, Math.abs(v));
      }),
    );
  });

  it("1 psi is 6894.757 Pa and 1 bar is 14.5038 psi", () => {
    expect(toDelta(q(1, "psi"), "Pa")).toBeCloseTo(6894.757293168, 9);
    expect(to(q(1, "bar"), "psi")).toBeCloseTo(14.5037738, 6);
  });

  it("refuses to add a pressure to a length", () => {
    expect(() => add(q(1, "bar"), q(1, "m"))).toThrow(DimensionError);
    expect(() => compare(q(1, "bar"), q(1, "m"))).toThrow(DimensionError);
  });

  it("rho*g*H comes out as a pressure", () => {
    const p = mul(mul(q(1000, "kg/m3"), q(9.81, "m/s2")), q(10, "m"));
    expect(toDelta(p, "Pa")).toBeCloseTo(98_100, 9);
    expect(() => to(p, "m")).toThrow(DimensionError);
  });

  it("rejects unknown units and non-finite values", () => {
    expect(() => q(1, "furlong")).toThrow(UnitError);
    // Names on Object.prototype are not units (they once read as a unit with no dimension).
    for (const u of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(() => q(1, u)).toThrow(UnitError);
      expect(() => to(q(1, "bar"), u)).toThrow(UnitError);
    }
    expect(() => q(Number.NaN, "bar")).toThrow(UnitError);
  });

  it("degC and K", () => {
    expect(to(q(25, "degC"), "K")).toBeCloseTo(298.15, 12);
  });
});
