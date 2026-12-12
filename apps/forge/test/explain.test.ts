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
