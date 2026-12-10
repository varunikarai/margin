/**
 * The refusal flag's first line. Jira shows a validator's message in a small flag (about 300 px,
 * five lines before it scrolls), so the first line has to say the decision in plain words; the
 * engine's trace follows unchanged. Found by hand on dev 8.15.0: Approve on MOC-13 opened with
 * "Margin: BLOCK. P-101: C2 10.80 barg ≥ … C1 NEEDS_MOC: impellerDiameter: 240 mm → 260 mm …", and
 * Close on MOC-17 with "Margin: C4 BLOCK. E-101: expiry 2026-12-01T23:59:59.999Z, evaluated at …".
 *
 * PROPOSED WORDING: waits for Aeshvarya's yes before merge.
 */
import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { closeGate } from "../backend/core/mocWorkflow.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { assess, inputProblem, refusalMessage } from "../backend/core/verdict.ts";
import { ChangeDataError } from "../backend/core/change.ts";

const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const plant = loadPlant();
const first = (m: string) => m.split("\n")[0];

describe("the Approve refusal flag", () => {
  it("opens with the decision and the limit in plain words, then the trace", () => {
    const msg = refusalMessage(assess(parseChange("MOC-13", demo("change-1")), plant));
    expect(first(msg)).toBe("Refused by Margin: P-101's change exceeds E-101 design pressure, 10.80 barg against 10.00 barg. Do not approve.");
    expect(msg.split("\n")[1]).toBe("");
    expect(msg.split("\n")[2]).toBe("Margin: BLOCK. P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.");
  });

  it("says what is missing when the change cannot be confirmed", () => {
    const msg = refusalMessage(assess(parseChange("MOC-18", demo("change-6")), plant));
    expect(first(msg)).toBe(
      "Refused by Margin: P-101's change cannot be confirmed with the data on record. Add the missing data in the Margin panel, then try again.",
    );
  });

  it("says so when the change itself cannot be read", () => {
    const msg = refusalMessage(inputProblem("MOC-9", "?", new ChangeDataError("MOC-9 has no proposed change recorded")));
    expect(first(msg)).toBe("Refused by Margin: the change on this work item cannot be read. Correct it in the Margin panel, then try again.");
    expect(msg).toContain("MOC-9 has no proposed change recorded");
  });
});

describe("the Close refusal flag for a temporary change past its end", () => {
  // C4-1.2.0: with no site offset, 2026-12-01 ended at 09:59:59.999Z (UTC+14:00), so the engine counts 5 days.
  it("opens with how long it is overdue and the two ways on, then the clock's arithmetic", () => {
    const d = closeGate(checkRaw("MOC-17", demo("change-5"), plant, new Date("2026-12-05T10:00:00Z")));
    expect(first(d.message ?? "")).toBe(
      'Refused by Margin: this temporary change is 5 days past its approved end, so it cannot simply be closed. Choose "Close: temporary change removed" once it is out, or "Extend: new review".',
    );
    expect((d.message ?? "").split("\n")[2]).toMatch(/^Margin: C4 BLOCK\. E-101: expiry 2026-12-01T09:59:59\.999Z \(end of 2026-12-01 at UTC\+14:00/m);
  });
});
