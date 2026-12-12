import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, C6, EngineInputError } from "../src/index.ts";

const m = (value: number, unit: string) => ({ value, unit, source: "DATASHEET" as const });
const cfg = { g: m(9.81, "m/s2"), estimateBand: 0.1 };

function line(o: { p0: number; t0: number; t1: number; beta: number; kappa: number; design: number }): Equipment {
  return {
    tag: "L-1",
    kind: "line",
    design: {
      canBeBlockedIn: true as never,
      blockedInPressure: m(o.p0, "barg"),
      blockedInTemperature: m(o.t0, "degC"),
      maxTemperature: m(o.t1, "degC"),
      thermalExpansionCoeff: m(o.beta, "1/K"),
      compressibility: m(o.kappa, "1/Pa"),
      designPressure: m(o.design, "barg"),
    },
  };
}
const touch = (newSpec: Record<string, unknown>): Change => ({ id: "C", assetTag: "L-1", type: "permanent", oldSpec: {}, newSpec });

const liquid = fc.record({
  p0: fc.double({ min: 0, max: 20, noNaN: true }),
  t0: fc.double({ min: 5, max: 60, noNaN: true }),
  rise: fc.double({ min: 0.001, max: 40, noNaN: true }),
  beta: fc.double({ min: 1e-4, max: 1.5e-3, noNaN: true }),
  kappa: fc.double({ min: 3e-10, max: 2e-9, noNaN: true }),
  design: fc.double({ min: 1, max: 300, noNaN: true }),
});

describe("C6 trapped-liquid thermal expansion, properties", () => {
  it("Δp is (β/κ)·ΔT, and the verdict follows p_final against design pressure", () => {
    fc.assert(
      fc.property(liquid, (x) => {
        const r = C6.run(touch({ maxTemperature: m(x.t0 + x.rise, "degC") }), [line({ ...x, t1: x.t0 + x.rise })], cfg);
        const dp = (x.beta / x.kappa) * x.rise / 1e5;
        expect(r.outputs["pressureRise"]!.value).toBeCloseTo(dp, 6);
        const pf = x.p0 + dp;
        if (pf >= x.design * (1 + 1e-6)) expect(r.status).toBe("BLOCK");
        if (pf <= x.design * (1 - 1e-6)) expect(r.status).toBe("PASS");
      }),
    );
  });

  it("with no warming, p_final is the blocked-in pressure and the verdict still follows it against design", () => {
    fc.assert(
      fc.property(liquid, fc.double({ min: 0, max: 20, noNaN: true }), (x, cool) => {
        const t1 = x.t0 - cool;
        const r = C6.run(touch({ maxTemperature: m(t1, "degC") }), [line({ ...x, t1 })], cfg);
        expect(r.outputs["pressureRise"]!.value).toBe(0);
        expect(r.outputs["finalPressure"]!.value).toBeCloseTo(x.p0, 9);
        if (x.p0 >= x.design * (1 + 1e-6)) expect(r.status).toBe("BLOCK");
        if (x.p0 <= x.design * (1 - 1e-6)) expect(r.status).toBe("PASS");
      }),
    );
  });

  it("a PASS never has p_final at or above design pressure, warming or not", () => {
    fc.assert(
      fc.property(liquid, fc.double({ min: -20, max: 40, noNaN: true }), (x, dT) => {
        const r = C6.run(touch({ maxTemperature: m(x.t0 + dT, "degC") }), [line({ ...x, t1: x.t0 + dT })], cfg);
        if (r.status === "PASS") expect(r.outputs["finalPressure"]!.value).toBeLessThan(x.design * (1 + 1e-9));
      }),
    );
  });

  it("warming more never lowers the final pressure", () => {
    fc.assert(
      fc.property(liquid, fc.double({ min: 0.001, max: 10, noNaN: true }), (x, more) => {
        const run = (t1: number) => C6.run(touch({ maxTemperature: m(t1, "degC") }), [line({ ...x, t1 })], cfg).outputs["finalPressure"]!.value;
        expect(run(x.t0 + x.rise + more)).toBeGreaterThan(run(x.t0 + x.rise));
      }),
    );
  });

  it("a bulk modulus gives the same answer as its inverse compressibility", () => {
    fc.assert(
      fc.property(liquid, (x) => {
        const a = C6.run(touch({ maxTemperature: m(x.t0 + x.rise, "degC") }), [line({ ...x, t1: x.t0 + x.rise })], cfg);
        const l = line({ ...x, t1: x.t0 + x.rise });
        delete l.design["compressibility"];
        l.design["bulkModulus"] = m(1 / x.kappa / 1e6, "MPa");
        const b = C6.run(touch({ maxTemperature: m(x.t0 + x.rise, "degC") }), [l], cfg);
        expect(b.status).toBe(a.status);
        expect(b.outputs["pressureRise"]!.value).toBeCloseTo(a.outputs["pressureRise"]!.value, 6);
      }),
    );
  });

  it("temperatures in K and °C give the same rise", () => {
    const x = { p0: 3, t0: 25, t1: 30, beta: 3.03e-4, kappa: 4.48e-10, design: 10 };
    const l = line(x);
    l.design["blockedInTemperature"] = m(298.15, "K");
    l.design["maxTemperature"] = m(303.15, "K");
    const a = C6.run(touch({ maxTemperature: m(303.15, "K") }), [l], cfg);
    expect(a.outputs["pressureRise"]!.value).toBeCloseTo(33.8170, 3);
  });

  it("rejects a non-positive β or κ and a temperature given in the wrong unit", () => {
    const x = { p0: 3, t0: 25, t1: 30, beta: 3.03e-4, kappa: 4.48e-10, design: 10 };
    expect(() => C6.run(touch({ thermalExpansionCoeff: m(-1e-5, "1/K") }), [line(x)], cfg)).toThrow(EngineInputError);
    expect(() => C6.run(touch({ compressibility: m(0, "1/Pa") }), [line(x)], cfg)).toThrow(EngineInputError);
    expect(() => C6.run(touch({ maxTemperature: m(30, "barg") }), [line(x)], cfg)).toThrow(EngineInputError);
  });

  it("applies only to a line or an exchanger, and only when the change touches one of its inputs", () => {
    const x = { p0: 3, t0: 25, t1: 30, beta: 3.03e-4, kappa: 4.48e-10, design: 10 };
    expect(C6.appliesTo(touch({ maxTemperature: m(30, "degC") }), [line(x)])).toBe(true);
    expect(C6.appliesTo(touch({ insulation: "removed" }), [line(x)])).toBe(false);
    expect(C6.appliesTo({ ...touch({ maxTemperature: m(30, "degC") }), assetTag: "V-1" }, [{ tag: "V-1", kind: "vessel", design: {} }])).toBe(false);
    expect(C6.appliesTo({ ...touch({ maxTemperature: m(30, "degC") }), assetTag: "E-1" }, [{ tag: "E-1", kind: "exchanger", design: {} }])).toBe(true);
    expect(C6.appliesTo({ ...touch({ insulation: "removed" }), assetTag: "E-1" }, [{ tag: "E-1", kind: "exchanger", design: {} }])).toBe(false);
  });

  it("gives an exchanger shell the same verdict and numbers as a line with the same data (C6-1.3.0)", () => {
    const x = { p0: 3, t0: 25, t1: 30, beta: 3.03e-4, kappa: 4.48e-10, design: 10 };
    const asLine = C6.run(touch({ maxTemperature: m(30, "degC") }), [line(x)], cfg);
    const shell = { ...line(x), kind: "exchanger" as const };
    const asShell = C6.run(touch({ maxTemperature: m(30, "degC") }), [shell], cfg);
    expect(asShell.status).toBe(asLine.status);
    expect(asShell.outputs).toEqual(asLine.outputs);
  });
});

describe("C6 refuses values below absolute zero", () => {
  const base = { p0: 3, t0: 25, t1: 30, beta: 3.03e-4, kappa: 4.48e-10, design: 10 };
  it("a maximum temperature below absolute zero is an input error, not a cooling that passes", () => {
    expect(() => C6.run(touch({ maxTemperature: m(-300, "degC") }), [line(base)], cfg)).toThrow(EngineInputError);
    expect(() => C6.run(touch({ blockedInTemperature: m(-273.15, "degC") }), [line(base)], cfg)).toThrow(/absolute zero/);
  });
  it("a blocked-in or design pressure below absolute zero is an input error", () => {
    expect(() => C6.run(touch({ blockedInPressure: m(-5, "barg") }), [line(base)], cfg)).toThrow(/blocked-in pressure is below absolute zero/);
    expect(() => C6.run(touch({ designPressure: m(-2, "barg") }), [line(base)], cfg)).toThrow(/design pressure is below absolute zero/);
  });
  it("a vacuum above absolute zero is still a value it computes with", () => {
    expect(C6.run(touch({ blockedInPressure: m(-0.5, "barg") }), [line(base)], cfg).status).toMatch(/BLOCK|PASS/);
  });
});
