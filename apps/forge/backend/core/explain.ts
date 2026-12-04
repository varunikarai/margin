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
  INPUT: "Input",
};

const NEXT: Record<Status, string> = {
  PASS: "The approval may proceed.",
  NEEDS_MOC: "The approval may proceed as an MOC; the review record should include this result.",
  NEEDS_DATA: "Add the data listed below, then run the check again.",
  BLOCK: "The approval is refused. Change the proposal, or resolve the limit (for example a relief review) and run the check again.",
};

export function explain(a: Assessment): string[] {
  const lines = [`Verdict for ${a.changeId} (${a.assetTag}): ${a.status}. ${MEANING[a.status]}`];
  for (const l of a.limits) {
    const verb = l.exceeded ? "reaches or exceeds" : "stays below";
    lines.push(`${l.checkId}: ${l.value.toFixed(2)} ${l.unit} ${verb} the ${l.name} of ${l.limit.toFixed(2)} ${l.unit}.`);
  }
  for (const c of a.checks) {
    if (c.status === "PASS") continue;
    const name = CHECK_NAMES[c.checkId] ?? c.checkId;
    lines.push(`${name} (${c.checkId}) returned ${c.status}${c.estimate ? ", based on an estimate" : ""}.`);
    for (const n of c.notes) lines.push(`  ${n}`);
  }
  lines.push(NEXT[a.status]);
  return lines;
}
