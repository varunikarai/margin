import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, C3, EngineInputError, evaluate } from "../src/index.ts";

const KEYS = ["operatingPressureMax", "alarmHigh", "tripHighHigh", "setPressure", "designPressure"] as const;
const m = (value: number, unit = "barg") => ({ value, unit, source: "DATASHEET" as const });

function plant(v: number[]): Equipment[] {
  const [op, al, tr, set, dp] = v;
  return [
    {
      tag: "V-1",
      kind: "vessel",
      design: { operatingPressureMax: m(op!), alarmHigh: m(al!), tripHighHigh: m(tr!), designPressure: m(dp!) },
      reliefBasis: { psvTag: "PSV-1", scenariosCovered: ["fire"] },
    },
    { tag: "PSV-1", kind: "psv", design: { setPressure: m(set!) } },
  ];
}

const touch = (tag: string, key: string, value: number, unit = "barg"): Change => ({
  id: "C",
  assetTag: tag,
  type: "permanent",
  oldSpec: {},
  newSpec: { [key]: m(value, unit) },
});

// Five increasing gauge pressures, 0.5 to 60 barg, at least 0.01 bar apart.
const ordered = fc
  .array(fc.integer({ min: 50, max: 6000 }), { minLength: 5, maxLength: 5 })
  .map((xs) => [...new Set(xs)].sort((a, b) => a - b))
  .filter((xs) => xs.length === 5)
  .map((xs) => xs.map((x) => x / 100));

describe("C3 setpoint ordering, properties", () => {
  it("passes every strictly increasing set of layers, whichever layer is touched", () => {
    fc.assert(
      fc.property(ordered, fc.integer({ min: 0, max: 4 }), (v, k) => {
        const key = KEYS[k]!;
        const tag = key === "setPressure" ? "PSV-1" : "V-1";
        const r = C3.run(touch(tag, key, v[k]!), plant(v), { g: m(9.81, "m/s2"), estimateBand: 0.1 });
        expect(r.status).toBe("PASS");
      }),
    );
  });

  it("blocks when any two layers are swapped", () => {
    fc.assert(
      fc.property(ordered, fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), (v, i, j) => {
        fc.pre(i !== j);
        const w = [...v];
        [w[i], w[j]] = [w[j]!, w[i]!];
        const key = KEYS[Math.min(i, j)]!;
        const tag = key === "setPressure" ? "PSV-1" : "V-1";
        const r = C3.run(touch(tag, key, w[Math.min(i, j)]!), plant(w), { g: m(9.81, "m/s2"), estimateBand: 0.1 });
        expect(r.status).toBe("BLOCK");
      }),
    );
  });

  it("lets the relief set pressure equal design, but not any other pair", () => {
    const base = [5, 6, 7, 8, 9];
    const at = (i: number, j: number) => {
      const w = [...base];
      w[i] = w[j]!;
      return C3.run(touch("V-1", "alarmHigh", w[1]!), plant(w), { g: m(9.81, "m/s2"), estimateBand: 0.1 }).status;
    };
    expect(at(3, 4)).toBe("PASS");
    expect(at(0, 1)).toBe("BLOCK");
    expect(at(1, 2)).toBe("BLOCK");
    expect(at(2, 3)).toBe("BLOCK");
  });

  it("compares every pair, not only neighbours: with no trip, the alarm is still compared with the set pressure", () => {
    const p = plant([5, 6, 7, 8, 9]);
    delete p[0]!.design["tripHighHigh"];
    const r = C3.run(touch("V-1", "alarmHigh", 8.5), p, { g: m(9.81, "m/s2"), estimateBand: 0.1 });
    expect(r.status).toBe("BLOCK");
    expect(r.arithmetic.join("\n")).toContain("alarm (PAH) 8.500 barg ≥ relief set 8.000 barg");
  });

  it("checks every item a PSV protects; the worst decides", () => {
    const p = plant([5, 6, 7, 8, 9]);
    p.push({ tag: "V-2", kind: "vessel", design: { designPressure: m(8.2), tripHighHigh: m(8.1) }, reliefBasis: { psvTag: "PSV-1", scenariosCovered: [] } });
    expect(C3.run(touch("PSV-1", "setPressure", 8.15), p, { g: m(9.81, "m/s2"), estimateBand: 0.1 }).status).toBe("PASS");
    expect(C3.run(touch("PSV-1", "setPressure", 8.05), p, { g: m(9.81, "m/s2"), estimateBand: 0.1 }).status).toBe("BLOCK");
  });

  it("rejects a setpoint that is not a pressure", () => {
    expect(() => C3.run(touch("V-1", "alarmHigh", 9, "mm"), plant([5, 6, 7, 8, 9]), { g: m(9.81, "m/s2"), estimateBand: 0.1 })).toThrow(EngineInputError);
    expect(() => C3.run(touch("V-1", "alarmHigh", 9, "furlong"), plant([5, 6, 7, 8, 9]), { g: m(9.81, "m/s2"), estimateBand: 0.1 })).toThrow(EngineInputError);
  });

  it("rejects a pressure below absolute zero, proposed or on record, and accepts a full vacuum", () => {
    const cfg = { g: m(9.81, "m/s2"), estimateBand: 0.1 };
    fc.assert(
      fc.property(fc.double({ min: -100, max: -1.0133, noNaN: true }), fc.constantFrom(0, 1, 2, 4), (v, k) => {
        expect(() => C3.run(touch("V-1", KEYS[k]!, v), plant([5, 6, 7, 8, 9]), cfg)).toThrow(EngineInputError);
      }),
    );
    expect(() => C3.run(touch("PSV-1", "setPressure", -2), plant([5, 6, 7, 8, 9]), cfg)).toThrow(EngineInputError);
    expect(() => C3.run(touch("V-1", "alarmHigh", -0.5, "bara"), plant([5, 6, 7, 8, 9]), cfg)).toThrow(EngineInputError);
    expect(() => C3.run(touch("V-1", "alarmHigh", 6.5), plant([-3, 6, 7, 8, 9]), cfg)).toThrow(EngineInputError);
    const vac = C3.run(touch("V-1", "operatingPressureMax", 0, "bara"), plant([5, 6, 7, 8, 9]), cfg);
    expect(vac.status).toBe("PASS");
  });

  it("does not apply to a change with no setpoint", () => {
    const p = plant([5, 6, 7, 8, 9]);
    expect(C3.appliesTo(touch("V-1", "sealPartNumber", 1), p)).toBe(false);
  });

  // C3-1.3.0: before, C3 did not run here, so a PT alarm above the vessel's trip was allowed on C1 alone.
  it("never passes a layer value written on a transmitter or a pump: it is compared with nothing", () => {
    const p = plant([5, 6, 7, 8, 9]);
    p.push({ tag: "P-1", kind: "pump", design: {} }, { tag: "PT-1", kind: "transmitter", design: { alarmHigh: m(6, "barg") } });
    const cfg = { g: m(9.81, "m/s2"), estimateBand: 0.1 };
    for (const [tag, key] of [["PT-1", "alarmHigh"], ["PT-1", "tripHighHigh"], ["P-1", "designPressure"]] as const) {
      const c = touch(tag, key, 6.5);
      expect(C3.appliesTo(c, p)).toBe(true);
      const r = C3.run(c, p, cfg);
      expect(r.status).toBe("NEEDS_DATA");
      expect(r.notes.join(" ")).toContain(`on the item ${tag} protects`);
    }
    expect(() => C3.run(touch("PT-1", "alarmHigh", -3), p, cfg)).toThrow(/below absolute zero/);
  });

  it("blocks a broken order even when the design pressure is missing", () => {
    const p = plant([5, 6, 7, 8, 9]);
    delete p[0]!.design["designPressure"];
    expect(C3.run(touch("V-1", "alarmHigh", 7.5), p, { g: m(9.81, "m/s2"), estimateBand: 0.1 }).status).toBe("BLOCK");
    expect(C3.run(touch("V-1", "alarmHigh", 6.5), p, { g: m(9.81, "m/s2"), estimateBand: 0.1 }).status).toBe("NEEDS_DATA");
  });

  it("never passes a value proposed on the wrong item, since it was not compared", () => {
    const cfg = { g: m(9.81, "m/s2"), estimateBand: 0.1 };
    const r = C3.run(touch("V-1", "setPressure", 30), plant([5, 6, 7, 8, 9]), cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes[0]).toMatch(/^Not checked: setPressure belongs on its relief valve, not on V-1/);
    expect(C3.run(touch("PSV-1", "alarmHigh", 30), plant([5, 6, 7, 8, 9]), cfg).status).toBe("NEEDS_DATA");
    // A real break elsewhere still decides.
    const p = plant([5, 6, 7, 8, 9]);
    p[0]!.design["alarmHigh"] = m(7.5, "barg");
    expect(C3.run(touch("V-1", "setPressure", 30), p, cfg).status).toBe("BLOCK");
  });

  it("runs inside evaluate() next to C1", () => {
    const v = evaluate(touch("PSV-1", "setPressure", 9.5), plant([5, 6, 7, 8, 9]), undefined, undefined, new Date("2026-12-05T00:00:00Z"));
    expect(v.results.map((r) => r.checkId)).toEqual(["C1", "C3"]);
    expect(v.status).toBe("BLOCK");
  });
});
