/**
 * A newSpec field that almost spells one a check reads is refused, not counted
 * as an unknown design field: misspelt, the check that reads it never runs.
 */
import { describe, expect, it } from "vitest";
import { ChangeDataError, nearMiss, parseChange } from "../backend/core/change.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";

const plant = loadPlant();
const now = new Date("2026-12-12T09:00:00Z");
const p101 = (newSpec: Record<string, unknown>) => ({ assetTag: "P-101", type: "permanent", newSpec });

describe("newSpec field names", () => {
  it("P-101 at a misspelt impeller of 300 mm is refused, where it came back NEEDS_MOC, allowed", () => {
    const a = checkRaw("MOC-9", p101({ impellorDiameter: { value: 300, unit: "mm" } }), plant, now);
    expect(a.allowed).toBe(false);
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.checks.map((c) => c.checkId)).toEqual(["INPUT"]);
    expect(JSON.stringify(a)).toContain("Did you mean impellerDiameter?");
  });

  it("spelt right, it is read: 300 mm is over the casing maximum, and 260 mm is checked by C2", () => {
    expect(JSON.stringify(checkRaw("MOC-9", p101({ impellerDiameter: { value: 300, unit: "mm" } }), plant, now))).toContain("exceeds casing maximum");
    const a = checkRaw("MOC-9", p101({ impellerDiameter: { value: 260, unit: "mm" } }), plant, now);
    expect(a.checks.some((c) => c.checkId === "C2")).toBe(true);
    expect(checkRaw("MOC-9", p101({ impellorDiameter: { value: 260, unit: "mm" } }), plant, now).checks.map((c) => c.checkId)).toEqual(["INPUT"]);
  });

  it("another case, underscores, spaces or one letter off count as a near miss", () => {
    expect(nearMiss("impeller_diameter")).toBe("impellerDiameter");
    expect(nearMiss("ImpellerDiameter")).toBe("impellerDiameter");
    expect(nearMiss("design pressure")).toBe("designPressure");
    expect(nearMiss("sped")).toBe("speed");
    expect(nearMiss("shutofHead")).toBe("shutoffHead");
    expect(nearMiss("alarmHihg")).toBe("alarmHigh");
  });

  it("a field no check reads, and not close to one, stays a design field for C1", () => {
    for (const name of ["material", "model", "sealType", "notes", "supplier", "impellerDiameter", "speed"]) expect(nearMiss(name)).toBeUndefined();
    const a = checkRaw("MOC-9", p101({ material: "SS316" }), plant, now);
    expect(a.checks.some((c) => c.checkId === "INPUT")).toBe(false);
  });

  it("parseChange says which field was meant", () => {
    expect(() => parseChange("MOC-9", p101({ setPresure: { value: 10, unit: "barg" } }))).toThrow(ChangeDataError);
    expect(() => parseChange("MOC-9", p101({ setPresure: { value: 10, unit: "barg" } }))).toThrow(/Did you mean setPressure\?/);
  });
});
