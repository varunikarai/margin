import { beforeEach, describe, expect, it, vi } from "vitest";

// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));

import { readChangeProperty } from "../backend/jira.ts";
import { explainVerdict } from "../backend/action.ts";
import { explain } from "../backend/core/explain.ts";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { type ApprovedChange, withApproved } from "../backend/core/together.ts";
import { assess, inputProblem } from "../backend/core/verdict.ts";

const read = vi.mocked(readChangeProperty);
const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;

beforeEach(() => {
  read.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("explain", () => {
  it("restates a BLOCK with the limit and the refusal", () => {
    const lines = explain(assess(parseChange("MOC-3", demo("change-1")), loadPlant()));
    expect(lines[0]).toBe("Verdict for MOC-3 (P-101): BLOCK. The change takes the equipment past a design limit on record.");
    expect(lines).toContain("C2: 10.80 barg reaches or exceeds the E-101 design pressure of 10.00 barg.");
    expect(lines.some((l) => l.startsWith("Pump shutoff pressure (C2) returned BLOCK, based on an estimate."))).toBe(true);
    expect(lines.at(-1)).toMatch(/^The approval is refused\./);
    expect(lines.join(" ")).not.toContain("stays below");
  });

  it("says a NEEDS_MOC change may proceed as an MOC", () => {
    const lines = explain(assess(parseChange("MOC-4", demo("change-2")), loadPlant()));
    expect(lines[0]).toContain("NEEDS_MOC");
    expect(lines).toContain("C2: 10.80 barg stays below the E-102 design pressure of 16.00 barg.");
    expect(lines.at(-1)).toMatch(/may proceed as an MOC/);
  });

  it("lists what to add for NEEDS_DATA", () => {
    const lines = explain(assess(parseChange("MOC-9", { assetTag: "E-101", type: "permanent", newSpec: { alarmHigh: { value: 9.5, unit: "barg", source: "USER" } } }), loadPlant()));
    const want = lines.indexOf("  Record the old value (datasheet or previous spec) so the change can be compared with the design.");
    expect(want).toBeGreaterThan(0);
    // The data to add comes before the closing line, so it points up, not down.
    expect(lines.at(-1)).toBe("Add the data listed above, then run the check again.");
    expect(want).toBeLessThan(lines.length - 1);
  });

  it("says why a change could not be read, instead of pointing at a list that is not there", () => {
    const lines = explain(inputProblem("MOC-9", "?", new Error("MOC-9 has no proposed change recorded")));
    expect(lines).toEqual([
      "Verdict for MOC-9 (?): NEEDS_DATA. The change as recorded could not be read, so no check ran. An unreadable change is never treated as a pass.",
      "Input (INPUT) returned NEEDS_DATA.",
      "  MOC-9 has no proposed change recorded",
      "Correct or complete the change as stated above, then run the check again.",
    ]);
    const bad = explain(inputProblem("MOC-9", "E-101", new Error('type must be "permanent" or "temporary"')));
    expect(bad).toContain('  type must be "permanent" or "temporary"');
  });

  describe("says what decided the verdict, not a general reason", () => {
    const now = new Date("2026-12-12T09:00:00Z");
    const of = (id: string, raw: unknown, approved: ApprovedChange[] = []) => explain(withApproved(checkRaw(id, raw, loadPlant(), now), raw, approved, loadPlant()).assessment);
    const barg = (value: number) => ({ value, unit: "barg", source: "USER" });

    it("an overdue temporary change passes no design limit", () => {
      const lines = of("MOC-5", demo("change-5"));
      expect(lines[0]).toBe("Verdict for MOC-5 (E-101): BLOCK. The temporary change is past its approved end.");
      expect(lines.at(-1)).toBe("The approval is refused. Take the temporary change out, or renew it through a new MOC with a new end date.");
    });

    it("an alarm above its trip is an order, not a design limit", () => {
      const lines = of("MOC-6", { assetTag: "E-101", type: "permanent", newSpec: { alarmHigh: barg(9.5), tripHighHigh: barg(7) }, oldSpec: { alarmHigh: barg(8), tripHighHigh: barg(9) } });
      expect(lines[0]).toBe("Verdict for MOC-6 (E-101): BLOCK. The change puts the protection layers out of order.");
      expect(lines.at(-1)).toBe("The approval is refused. Put the setpoints back in order and run the check again.");
    });

    it("a change refused only together with an approved one says so and names it", () => {
      const lines = of("MOC-8", demo("change-8"), [{ id: "MOC-4", change: demo("change-4") }]);
      expect(lines[0]).toBe("Verdict for MOC-8 (P-101): BLOCK. The change may be approved alone, but not together with MOC-4, already approved.");
      expect(lines.at(-1)).toBe("The approval is refused. Change the proposal so both hold, or take MOC-4 out of force first, and run the check again.");
    });

    it("a contradiction with an approved change is not missing data", () => {
      const raw = { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 245, unit: "mm" }, shutoffHead: { value: 90, unit: "m", source: "USER" } } };
      const lines = of("MOC-9", raw, [{ id: "MOC-4", change: demo("change-4") }]);
      expect(lines[0]).toBe(
        "Verdict for MOC-9 (P-101): NEEDS_DATA. The change may be approved alone, but it could not be confirmed together with MOC-4, already approved. That is never treated as a pass.",
      );
      expect(lines.join("\n")).toContain("P-101.impellerDiameter: MOC-4 sets 260 mm, MOC-9 sets 245 mm");
      expect(lines.at(-1)).toBe("Settle this change with MOC-4 as stated above, then run the check again.");
    });

    it("a value with the wrong unit is named, and is not called missing", () => {
      const lines = of("MOC-9", { assetTag: "P-101", type: "permanent", newSpec: { densityMax: { value: 0.85, unit: "kg/m3", source: "USER" } } });
      expect(lines[0]).toContain("so its unit may be wrong");
      expect(lines.join("\n")).not.toContain("missing");
      expect(lines.join("\n")).toContain("P-101.densityMax: 850 kg/m3 on record → 0.85 kg/m3");
      expect(lines.at(-1)).toBe("Correct the value or its unit as stated above, then run the check again.");
    });
  });

  it("never uses the forbidden failure words", () => {
    for (const d of DEMO_CHANGES) {
      expect(explain(assess(parseChange(d.slot, d.change), loadPlant())).join(" ")).not.toMatch(/burst|rupture|explo|fail/i);
    }
  });
});

describe("explain_verdict action", () => {
  it("returns the verdict fields plus the explanation, read as the user", async () => {
    read.mockResolvedValue(demo("change-1"));
    const out = (await explainVerdict({ issueKey: "MOC-3" })) as { verdict: string; explanation: string[] };
    expect(out.verdict).toBe("BLOCK");
    expect(out.explanation[0]).toContain("MOC-3");
    expect(read).toHaveBeenCalledWith("MOC-3", "user");
  });

  it("requires an issue key", async () => {
    expect(await explainVerdict({})).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
  });

  it("refuses values given beside the key instead of explaining the stored change as if it covered them", async () => {
    read.mockResolvedValue(demo("change-2")); // P-102 260 mm: NEEDS_MOC, allowed
    const out = (await explainVerdict({ issueKey: "MOC-4", impellerDiameterMm: 300 } as never)) as { verdict: string; error: string; allowedOnApproval: boolean };
    expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    expect(out.error).toMatch(/^impellerDiameterMm: given with issueKey MOC-4, so not used\. explain_verdict reads the change recorded on that work item/);
    expect(await explainVerdict({ issueKey: "MOC-4", assetTag: "P-101" } as never)).toMatchObject({ verdict: "ERROR" });
    expect(await explainVerdict({ issueKey: "MOC-4", impeller_diameter_mm: 300 } as never)).toMatchObject({ verdict: "ERROR" });
    expect(read).not.toHaveBeenCalled();
    // The platform's context and blank values are not values.
    expect(await explainVerdict({ issueKey: "MOC-4", assetTag: "", context: { cloudId: "x" } } as never)).toMatchObject({ verdict: "NEEDS_MOC" });
  });

  it("reports an error, never a verdict, when Jira fails", async () => {
    read.mockRejectedValue(new Error("HTTP 500"));
    expect(await explainVerdict({ issueKey: "MOC-3" })).toMatchObject({ verdict: "ERROR", error: "HTTP 500" });
  });
});
