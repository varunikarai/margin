import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { equipmentOptions } from "../backend/core/proposal.ts";
import { assess, inputProblem } from "../backend/core/verdict.ts";
import { NEEDED_TEXT, editAction, neededFields, savedNote, shutoffHeadHelper } from "../src/frontend/next.ts";

const now = new Date("2026-12-04T00:00:00Z");
const assessOf = (slot: string) => assess(parseChange("X", DEMO_CHANGES.find((d) => d.slot === slot)!.change), loadPlant(), now);

// Found by hand on MOC-18 / PLANT-6: from NEEDS_DATA nothing pointed at the missing value, the
// form invited copying the 95 m on record, and after Save the verdict change went unsaid.
describe("NEEDS_DATA leads to the missing data", () => {
  it("P-101 at 245 mm (NEEDS_DATA, C2 estimate near the limit): primary 'Add the missing data', vendor head needed", () => {
    const a = assessOf("change-6");
    expect(a.status).toBe("NEEDS_DATA");
    expect(editAction(a)).toEqual({ label: "Add the missing data", primary: true });
    expect(neededFields(a)).toEqual(["shutoffHeadM"]);
  });

  it("an unreadable change asks to correct it, and needs no vendor head", () => {
    const a = inputProblem("MOC-1", "P-101", new Error("impeller diameter must be positive"));
    expect(editAction(a)).toEqual({ label: "Correct the change", primary: true });
    expect(neededFields(a)).toEqual([]);
  });

  it("every other demo verdict keeps a plain 'Edit change' and marks no field", () => {
    for (const d of DEMO_CHANGES.filter((x) => x.slot !== "change-6")) {
      const a = assessOf(d.slot);
      expect(a.status, d.slot).not.toBe("NEEDS_DATA");
      expect(editAction(a), d.slot).toEqual({ label: "Edit change", primary: false });
      expect(neededFields(a), d.slot).toEqual([]);
    }
  });

  it("the BLOCK on an estimate (P-101 at 260 mm) is not NEEDS_DATA, so no field is marked as missing", () => {
    expect(neededFields(assessOf("change-1"))).toEqual([]);
  });

  it("P-601 at 2000 kg/m3: the valve is listed, so the flow with this change in is what is missing", () => {
    const density = { densityMax: { value: 2000, unit: "kg/m3" } };
    const of = (newSpec: object) => assess(parseChange("X", { assetTag: "P-601", type: "permanent", newSpec }), loadPlant(), now);
    const a = of(density);
    expect(a.status).toBe("NEEDS_DATA");
    expect(neededFields(a)).toEqual(["flowAtRelievingPressureM3h"]);
    for (const f of neededFields(a)) expect(NEEDED_TEXT[f]).toBeDefined();
    const given = of({ ...density, flowAtRelievingPressure: { value: 11, unit: "m3/h", source: "VENDOR", ref: "vendor curve" } });
    expect(given.status).toBe("NEEDS_MOC");
    expect(neededFields(given)).toEqual([]);
  });

  it("no assessment, no needed fields", () => {
    expect(neededFields(null)).toEqual([]);
  });
});

describe("the shutoff head on record says which impeller it belongs to", () => {
  it("P-101: 95 m for the 240 mm impeller on record", () => {
    const p101 = equipmentOptions(loadPlant()).find((e) => e.tag === "P-101")!;
    expect(shutoffHeadHelper(p101.current)).toBe("On record now: 95 m, for the 240 mm impeller on record");
  });

  it("without a head on record there is nothing to say", () => {
    expect(shutoffHeadHelper({})).toBeUndefined();
  });
});

describe("after Save and check", () => {
  it("says the move from NEEDS_DATA to NEEDS_MOC and that approval may go ahead", () => {
    expect(savedNote({ status: "NEEDS_DATA" }, { status: "NEEDS_MOC", allowed: true })).toBe(
      "Saved and checked again: NEEDS_DATA → NEEDS_MOC, may be approved.",
    );
  });

  it("says when nothing moved", () => {
    expect(savedNote({ status: "BLOCK" }, { status: "BLOCK", allowed: false })).toBe("Saved and checked again: still BLOCK, approval refused.");
  });

  it("the first save has no before", () => {
    expect(savedNote(null, { status: "PASS", allowed: true })).toBe("Saved and checked: PASS, may be approved.");
  });
});
