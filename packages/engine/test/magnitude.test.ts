import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Change, type EngineConfig, type Equipment, MAGNITUDE_VERSION, evaluate, magnitudeSuspects } from "../src/index.ts";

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
