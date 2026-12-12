/**
 * A plain-language explanation of an assessment, built from a fixed template.
 *
 * This is the deterministic explanation: it only restates what the engine
 * returned, so it can never overstate a verdict. Any language-model wording
 * added later sits next to it, never in place of it.
 */

import type { Status } from "@margin/engine";
import type { Assessment } from "./verdict.ts";

const MEANING: Record<Status, string> = {
  PASS: "The change stays within every design limit that was checked.",
  NEEDS_MOC:
    "The change is not a replacement in kind, so it needs a management-of-change review. No design limit checked is exceeded.",
  NEEDS_DATA: "The checks could not confirm the change is within its limits because data is missing. Missing data is never treated as a pass.",
  BLOCK: "The change takes the equipment past a design limit on record.",
};

export const CHECK_NAMES: Record<string, string> = {
  C1: "Replacement in kind",
  C2: "Pump shutoff pressure",
  C3: "Setpoint ordering",
  C4: "Temporary-change clock",
  C5: "Relief basis",
  C6: "Trapped-liquid thermal expansion",
  B7: "Together with approved changes",
  INPUT: "Input",
  UNITS: "Units against the record",
};

const NEXT: Record<Status, string> = {
  PASS: "The approval may proceed.",
  NEEDS_MOC: "The approval may proceed as an MOC; the review record should include this result.",
  NEEDS_DATA: "Add the data listed above, then run the check again.",
  BLOCK: "The approval is refused. Change the proposal, or resolve the limit (for example a relief review) and run the check again.",
};

/** Said instead when a design pressure is passed and a relief valve carries it (C2-1.3.0). */
const MEANING_RELIEF =
  "The change needs a management-of-change review. It goes past a design pressure and relies on a relief valve on record that is set and sized for it; the review must confirm that relief basis.";

/** Said instead when the change itself could not be read, so no check ran. */
const UNREADABLE = "The change as recorded could not be read, so no check ran. An unreadable change is never treated as a pass.";
const UNREADABLE_NEXT = "Correct or complete the change as stated above, then run the check again.";

export function explain(a: Assessment): string[] {
  const unreadable = a.checks.length > 0 && a.checks.every((c) => c.checkId === "INPUT");
  const lines = [`Verdict for ${a.changeId} (${a.assetTag}): ${a.status}. ${unreadable ? UNREADABLE : a.limits.some((l) => l.carriedBy) && a.status === "NEEDS_MOC" ? MEANING_RELIEF : MEANING[a.status]}`];
  for (const l of a.limits) {
    const verb = l.exceeded ? "reaches or exceeds" : "stays below";
    lines.push(
      `${l.checkId}: ${l.value.toFixed(2)} ${l.unit} ${verb} the ${l.name} of ${l.limit.toFixed(2)} ${l.unit}.` +
        (l.carriedBy ? ` ${l.carriedBy} is set and sized to relieve it.` : ""),
    );
  }
  for (const c of a.checks) {
    if (c.status === "PASS") continue;
    const name = CHECK_NAMES[c.checkId] ?? c.checkId;
    lines.push(`${name} (${c.checkId}) returned ${c.status}${c.estimate ? ", based on an estimate" : ""}.`);
    // An input problem has no notes: its reason is its one arithmetic line.
    if (c.checkId === "INPUT") for (const r of c.arithmetic) lines.push(`  ${r}`);
    for (const n of c.notes) lines.push(`  ${n}`);
  }
  lines.push(unreadable ? UNREADABLE_NEXT : NEXT[a.status]);
  return lines;
}
