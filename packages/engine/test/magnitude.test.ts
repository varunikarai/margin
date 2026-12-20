import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Change, type EngineConfig, type Equipment, MAGNITUDE_VERSION, evaluate, magnitudeShift, magnitudeSuspects } from "../src/index.ts";

interface Vector {
  id: string;
  description: string;
  config: EngineConfig;
  plant: Equipment[];
  change: Change;
  expected: { status: string; fields: string[] };
}
const doc = JSON.parse(readFileSync(fileURLToPath(new URL("../../../test-vectors/input-guard.json", import.meta.url)), "utf8")) as { formulaVersion: string; vectors: Vector[] };
const m = (value: number, unit: string) => ({ value, unit, source: "DATASHEET" as const });
const change = (assetTag: string, newSpec: Change["newSpec"]): Change => ({ id: "t", assetTag, type: "permanent", oldSpec: {}, newSpec });

describe("the ten-times guard", () => {
  it("targets the current formula version", () => expect(doc.formulaVersion).toBe(MAGNITUDE_VERSION));
  for (const v of doc.vectors) {
    it(`${v.id}: ${v.description}`, () => {
      expect(magnitudeSuspects(v.change, v.plant).map((s) => s.field).sort()).toEqual([...v.expected.fields].sort());
      const guard = evaluate(v.change, v.plant, v.config).results.find((r) => r.checkId === "UNITS");
      expect(guard?.status ?? "PASS").toBe(v.expected.status);
    });
  }

  // Red team, 2026-12-11: both came back NEEDS_MOC, allowed, with only a warning.
  it("turns an allowed change into NEEDS_DATA, and never softens a BLOCK", () => {
    const line: Equipment = {
      tag: "L-1", kind: "line",
      design: {
        designPressure: m(10, "barg"), blockedInPressure: m(3, "barg"), blockedInTemperature: m(25, "degC"), maxTemperature: m(45, "degC"),
        thermalExpansionCoeff: m(3e-4, "1/K"), compressibility: m(4.5e-10, "1/Pa"),
      },
    };
    const closedIn = { canBeBlockedIn: true };
    expect(evaluate(change("L-1", { ...closedIn, designPressure: m(10, "barg") }), [line]).status).toBe("BLOCK");
    const slip = evaluate(change("L-1", { ...closedIn, designPressure: m(1450, "barg") }), [line]);
    expect(slip.results.find((r) => r.checkId === "C6")!.status).toBe("PASS");
    expect(slip.status).toBe("NEEDS_DATA");
    expect(slip.results.at(-1)!.arithmetic[0]).toBe("L-1.designPressure: 10 barg on record → 1450 barg, about 132 times larger → check the unit");
    expect(evaluate(change("L-1", { ...closedIn, bulkModulus: m(22000, "MPa"), compressibility: m(4.5e-11, "1/Pa") }), [line]).status).toBe("BLOCK");
  });
});

describe("how far off counts", () => {
  const shift = (field: string, a: [number, string], b: [number, string]) => magnitudeShift(field, m(...a), m(...b));

  it("ten times exactly, either way, and not just under", () => {
    expect(shift("speed", [300, "rpm"], [3000, "rpm"])).toBe("about 10 times larger");
    expect(shift("speed", [3000, "rpm"], [300, "rpm"])).toBe("about 10 times smaller");
    expect(shift("speed", [300, "rpm"], [2990, "rpm"])).toBeUndefined();
    expect(shift("speed", [3000, "rpm"], [301, "rpm"])).toBeUndefined();
  });

  // 0.21 m / 0.021 m is 9.999999999999998 in floating point, so a decimal point one place out went through.
  it("ten times exactly counts whatever the rounding in the unit conversion", () => {
    for (const [field, from, to, unit] of [
      ["impellerDiameter", 21, 210, "mm"],
      ["impellerDiameter", 355, 35.5, "mm"],
      ["speed", 250, 2500, "rpm"],
      ["ratedCapacity", 10, 100, "m3/h"],
      ["designPressure", 8.8, 88, "barg"],
      ["suctionPressureMax", 4.1, 0.41, "barg"],
    ] as const) expect(shift(field, [from, unit], [to, unit]), `${field} ${from} → ${to} ${unit}`).toMatch(/^about 10 times/);
  });

  it("every one-decimal value moved one decimal place is caught", () => {
    const missed: string[] = [];
    for (let i = 10; i <= 1000; i++) {
      for (const [field, unit] of [["impellerDiameter", "mm"], ["speed", "rpm"], ["densityMax", "kg/m3"], ["shutoffHead", "m"], ["ratedCapacity", "m3/h"], ["suctionPressureMax", "barg"]] as const) {
        if (!shift(field, [i / 10, unit], [i, unit])) missed.push(`${field} ${i / 10} → ${i}`);
        if (!shift(field, [i, unit], [i / 10, unit])) missed.push(`${field} ${i} → ${i / 10}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it("the same value in another unit is not a slip; a value in another dimension, at zero or below is not compared", () => {
    expect(shift("impellerDiameter", [240, "mm"], [0.24, "m"])).toBeUndefined();
    expect(shift("designPressure", [10, "bar"], [10, "m"])).toBeUndefined();
    for (const [a, b] of [[0, 5], [5, 0], [-5, 5], [5, -5]] as const) expect(shift("flow", [a, "m3/h"], [b, "m3/h"]), `${a}, ${b}`).toBeUndefined();
    expect(shift("speed", [300, "rpm"], [3000, "furlong"])).toBeUndefined();
    expect(magnitudeShift("notes", "old", "new")).toBeUndefined();
    expect(magnitudeShift("x", null, m(1, "m"))).toBeUndefined();
    expect(magnitudeShift("x", { value: "1", unit: "m" }, m(100, "m"))).toBeUndefined();
  });

  it("gauge pressures are compared as gauge too: up for any field, down only where lower is the risky way", () => {
    expect(shift("designPressure", [1.5, "barg"], [15, "barg"])).toBe("about 10 times larger as gauge pressure");
    expect(shift("suctionPressureMax", [1.5, "barg"], [0.15, "barg"])).toBe("about 10 times smaller as gauge pressure");
    expect(shift("blockedInPressure", [1.5, "barg"], [15, "kPag"])).toBe("about 10 times smaller as gauge pressure");
    expect(shift("designPressure", [1.5, "barg"], [0.15, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [1.5, "barg"], [0.2, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [1.5, "barg"], [0.151, "barg"])).toBeUndefined();
    expect(shift("designPressure", [1.5, "barg"], [14, "barg"])).toBeUndefined();
  });

  it("the gauge rule needs a record of at least 1 barg, a positive new value and two gauge units", () => {
    expect(shift("suctionPressureMax", [1, "barg"], [0.1, "barg"])).toBe("about 10 times smaller as gauge pressure");
    expect(shift("suctionPressureMax", [0.9, "barg"], [0.05, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [1.5, "barg"], [0, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [1.5, "barg"], [-0.5, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [2.51325, "bar"], [0.15, "barg"])).toBeUndefined();
    expect(shift("suctionPressureMax", [1.5, "barg"], [1.16, "bar"])).toBeUndefined();
  });

  // C2 reads newSpec, so a good value under proposedSetpoints must not hide the one it computes with.
  it("reads a field given in both places in both, and names it once", () => {
    const pump: Equipment = { tag: "P-1", kind: "pump", design: { densityMax: m(850, "kg/m3") } };
    const given = (a: number, b: number) => magnitudeSuspects({ ...change("P-1", { densityMax: m(a, "kg/m3") }), proposedSetpoints: { densityMax: m(b, "kg/m3") } }, [pump]).map((s) => [s.field, s.proposed.value]);
    expect(given(0.85, 850)).toEqual([["densityMax", 0.85]]);
    expect(given(850, 0.85)).toEqual([["densityMax", 0.85]]);
    expect(given(0.85, 0.9)).toEqual([["densityMax", 0.85]]);
    expect(given(850, 860)).toEqual([]);
  });

  it("reads setpoints as well, and says nothing about equipment it does not have", () => {
    const line: Equipment = { tag: "L-1", kind: "line", design: { highAlarm: m(5, "barg") } };
    const c = { ...change("L-1", {}), proposedSetpoints: { highAlarm: m(72, "barg") } };
    expect(magnitudeSuspects(c, [line]).map((s) => s.field)).toEqual(["highAlarm"]);
    expect(magnitudeSuspects({ ...c, assetTag: "L-2" }, [line])).toEqual([]);
  });
});
