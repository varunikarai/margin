import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { buildRecord, changeHash, hashOf, approvalState } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { searchVerdict } from "../backend/core/search.ts";

const plant = loadPlant();
const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;

describe("searchable verdict (issue property margin)", () => {
  it("copies a BLOCK unchanged, names the failing check, and says no approval exists", () => {
    const raw = change("change-1");
    const a = checkRaw("MOC-3", raw, plant);
    const v = searchVerdict({ assessment: a, raw, approval: approvalState([], changeHash(raw), hashOf(plant)), source: "validator", recordId: "r1" });
    expect(v).toMatchObject({ verdict: "BLOCK", allowed: "no", failingCheck: "C2", approvalHolds: "none", overdue: "no", recordId: "r1" });
    expect(v.failingChecks).toContain("C2");
  });

  it("flags an overdue temporary change from C4", () => {
    const raw = change("change-5");
    const a = checkRaw("MOC-5", raw, plant, new Date("2026-12-05T06:00:00Z"));
    const v = searchVerdict({ assessment: a, raw, approval: undefined, source: "c4-clock" });
    expect(v).toMatchObject({ temporary: "yes", overdue: "yes", approvalHolds: "unknown", source: "c4-clock" });
    expect(v.recordId).toBeUndefined();
  });

  it("says an approval holds, then no longer holds once the change is edited", () => {
    const raw = change("change-2");
    const a = checkRaw("MOC-4", raw, plant);
    const approved = buildRecord({ issueKey: "MOC-4", surface: "validator", actor: {}, raw, plant, assessment: a });
    const holds = searchVerdict({ assessment: a, raw, approval: approvalState([approved], changeHash(raw), hashOf(plant)), source: "panel-recheck" });
    expect(holds).toMatchObject({ allowed: "yes", failingCheck: "none", approvalHolds: "yes", approval: "holds" });
    const edited = { ...(raw as object), expiry: "2027-01-31", type: "temporary" };
    const after = searchVerdict({ assessment: checkRaw("MOC-4", edited, plant), raw: edited, approval: approvalState([approved], changeHash(edited), hashOf(plant)), source: "panel-save" });
    expect(after).toMatchObject({ approvalHolds: "no", approval: "edited" });
  });
});
