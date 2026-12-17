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

/**
 * Said instead when the approval is refused for something other than a design
 * limit the change passes on its own: the first that holds is used.
 */
const BLOCK_WORDS: Record<string, { meaning: string; next: string }> = {
  C3: {
    meaning: "The change puts the protection layers out of order.",
    next: "Put the setpoints back in order and run the check again.",
  },
  C4: {
    meaning: "The temporary change is past its approved end.",
    next: "Take the temporary change out, or renew it through a new MOC with a new end date.",
  },
  C5: {
    meaning: "The relief basis on record does not cover the change.",
    next: "Change the proposal, or review the relief basis and run the check again.",
  },
};

/** Said instead when the data is there but cannot be relied on: nothing is missing. */
const UNITS_WORDS = {
  meaning: "The change sets a value ten times or more off the plant record, so its unit may be wrong. An unconfirmed value is never treated as a pass.",
  next: "Correct the value or its unit as stated above, then run the check again.",
};

/** Said instead when a design pressure is passed and a relief valve carries it (C2-1.3.0). */
const MEANING_RELIEF =
  "The change needs a management-of-change review. It goes past a design pressure and relies on a relief valve on record that is set and sized for it; the review must confirm that relief basis.";

/** Said instead when the change itself could not be read, so no check ran. */
const UNREADABLE = "The change as recorded could not be read, so no check ran. An unreadable change is never treated as a pass.";
const UNREADABLE_NEXT = "Correct or complete the change as stated above, then run the check again.";

/** What the verdict means and what to do next, from the check that decided it. */
function wording(a: Assessment): { meaning: string; next: string } {
  const decided = new Set(a.checks.filter((c) => c.status === a.status).map((c) => c.checkId));
  const usual = { meaning: MEANING[a.status], next: NEXT[a.status] };
  const others = (a.together ?? []).join(" and ");
  if (a.status === "BLOCK") {
    if (decided.has("B7")) {
      return {
        meaning: `The change may be approved alone, but not together with ${others}, already approved.`,
        next: `The approval is refused. Change the proposal so both hold, or take ${others} out of force first, and run the check again.`,
      };
    }
    if (a.limits.some((l) => l.exceeded && !l.carriedBy)) return usual;
    const id = Object.keys(BLOCK_WORDS).find((k) => decided.has(k));
    if (!id) return usual;
    return { meaning: BLOCK_WORDS[id]!.meaning, next: `The approval is refused. ${BLOCK_WORDS[id]!.next}` };
  }
  if (a.status === "NEEDS_DATA") {
    if (decided.has("UNITS")) return UNITS_WORDS;
    if (decided.has("B7")) {
      return {
        meaning: `The change may be approved alone, but it could not be confirmed together with ${others}, already approved. That is never treated as a pass.`,
        next: `Settle this change with ${others} as stated above, then run the check again.`,
      };
    }
  }
  if (a.status === "NEEDS_MOC" && a.limits.some((l) => l.carriedBy)) return { ...usual, meaning: MEANING_RELIEF };
  return usual;
}

export function explain(a: Assessment): string[] {
  const unreadable = a.checks.length > 0 && a.checks.every((c) => c.checkId === "INPUT");
  const { meaning, next } = unreadable ? { meaning: UNREADABLE, next: UNREADABLE_NEXT } : wording(a);
  const lines = [`Verdict for ${a.changeId} (${a.assetTag}): ${a.status}. ${meaning}`];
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
    // These name the value or the contradiction only in their arithmetic, never in a note or a limit line.
    const unsaid = c.checkId === "INPUT" || c.checkId === "UNITS" || (c.checkId === "B7" && c.status === "NEEDS_DATA");
    if (unsaid) for (const r of c.arithmetic) lines.push(`  ${r}`);
    for (const n of c.notes) lines.push(`  ${n}`);
  }
  lines.push(next);
  return lines;
}
