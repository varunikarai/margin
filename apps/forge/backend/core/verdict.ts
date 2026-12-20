/**
 * Everything between "a proposed change" and "what Jira, Rovo and the panel
 * say about it". Pure functions only: no Forge APIs, so all of it is unit tested.
 *
 * The engine decides. This module only runs it and words its answer.
 */

import {
  type Change,
  type CheckResult,
  type Equipment,
  type Status,
  type Verdict,
  DEFAULT_CONFIG,
  EngineInputError,
  evaluate,
} from "@margin/engine";
import { ChangeDataError } from "./change.ts";
import { type Maths, NO_MATHS, mathsOf } from "./maths.ts";

/** One line per check for the panel, the action and the refusal message. */
export interface CheckLine {
  checkId: string;
  status: Status;
  arithmetic: string[];
  notes: string[];
  estimate: boolean;
  formulaVersion: string;
  /** Formula, inputs with their sources, results and citations: the check redone by hand. */
  maths: Maths;
}

/** The headline comparison when a check compared a value against a limit. */
export interface LimitLine {
  checkId: string;
  name: string;
  value: number;
  limit: number;
  unit: string;
  exceeded: boolean;
  /** The relief valve the engine found set and sized for it (C2-1.3.0): over design, for MOC review, not refused. */
  carriedBy?: string;
}

export interface Assessment {
  changeId: string;
  assetTag: string;
  status: Status;
  /** True when the gated transition may go ahead. */
  allowed: boolean;
  headline: string;
  limits: LimitLine[];
  checks: CheckLine[];
  engineVersion: string;
  computedAt: string;
  /** The approved changes this one was checked together with (core/together.ts); absent when there were none. */
  together?: string[];
}

/**
 * Which verdicts the MOC approval transition lets through.
 *
 * - PASS: within every limit checked.
 * - NEEDS_MOC: the change is not a replacement in kind, so it needs MOC
 *   review. The work item being approved *is* that review, so the approval
 *   may proceed (with the result on record in the panel).
 * - NEEDS_DATA: refused. A limit could not be confirmed, and missing data
 *   never passes.
 * - BLOCK: refused. A design limit is exceeded.
 */
export const ALLOWED_ON_APPROVAL: ReadonlySet<Status> = new Set<Status>(["PASS", "NEEDS_MOC"]);

const STATUS_WORDS: Record<Status, string> = {
  PASS: "within the limits checked",
  NEEDS_MOC: "not a replacement in kind; MOC review required",
  NEEDS_DATA: "cannot be confirmed with the data on record",
  BLOCK: "breaks a design limit or rule",
};

function round(x: number, dp = 2): string {
  return x.toFixed(dp);
}

/** Pull the "value vs limit" comparison out of a check result, if it made one. */
function limitLine(r: CheckResult): LimitLine | undefined {
  if (r.limitHit) {
    return {
      checkId: r.checkId,
      name: r.limitHit.name,
      value: r.limitHit.value.value,
      limit: r.limitHit.limit.value,
      unit: r.limitHit.limit.unit,
      exceeded: true,
    };
  }
  // Below the limit, only C2 compares a number with a limit: report its p_max
  // against the tightest downstream design pressure it used. Other checks
  // (C5 reuses C2's output) say their own result in their arithmetic.
  if (r.checkId !== "C2") return undefined;
  const p = r.outputs["shutoffDischargePressure"];
  if (!p) return undefined;
  let best: LimitLine | undefined;
  for (const [key, m] of Object.entries(r.inputs)) {
    if (!key.endsWith(".designPressure") || m.unit !== p.unit) continue;
    const tag = key.slice(0, -".designPressure".length);
    if (!best || m.value < best.limit) {
      // Same rule as the engine: within one part in 10^9 of the limit counts as at it.
      const exceeded = p.value >= m.value * (1 - 1e-9);
      const psv = r.textInputs?.[`${tag}.carriedBy`]?.value;
      best = { checkId: r.checkId, name: `${tag} design pressure`, value: p.value, limit: m.value, unit: p.unit, exceeded, ...(exceeded && psv ? { carriedBy: psv } : {}) };
    }
  }
  return best;
}

/**
 * What a BLOCK means when no design-pressure line is exceeded: a broken
 * setpoint order or an overdue temporary change is not a design limit.
 */
const BLOCK_WORDS: Record<string, string> = {
  C3: "protection layers out of order",
  C4: "temporary change past its approved end",
  C5: "relief basis does not cover this change",
  C6: "trapped liquid can pass design pressure",
};

/** The refusal's first line when a BLOCK passes no design pressure: what the check found. */
const REFUSAL_WORDS: Record<string, string> = {
  C3: "has its protection layers out of order",
  C4: "is a temporary change past its approved end date",
  C5: "is not covered by the relief basis on record",
  C6: "can trap liquid that warms past design pressure",
};

function headlineFor(change: Change, v: Verdict, limits: LimitLine[]): string {
  const hit = limits.find((l) => l.exceeded);
  if (v.status === "BLOCK" && hit) {
    return `${change.assetTag}: ${hit.checkId} ${round(hit.value)} ${hit.unit} ≥ ${hit.name} ${round(hit.limit)} ${hit.unit}.`;
  }
  if (v.status === "BLOCK") {
    const words = v.results.filter((r) => r.status === "BLOCK").map((r) => `${r.checkId} ${BLOCK_WORDS[r.checkId] ?? "blocks"}`);
    if (words.length) return `${change.assetTag}: ${words.join("; ")}.`;
  }
  const first = limits[0];
  const cmp = first
    ? ` ${first.checkId} ${round(first.value)} ${first.unit} ${first.exceeded ? "≥" : "<"} ${first.name} ${round(first.limit)} ${first.unit}${first.carriedBy ? `, which ${first.carriedBy} is sized to relieve` : ""}.`
    : "";
  return `${change.assetTag}: ${STATUS_WORDS[v.status]}.${cmp}`;
}

/** Run the engine on a parsed change and summarise the verdict. */
export function assess(change: Change, plant: Equipment[], now?: Date): Assessment {
  const v = evaluate(change, plant, DEFAULT_CONFIG, undefined, now);
  const limits = v.results.map((r) => limitLine(r)).filter((l): l is LimitLine => l !== undefined);
  return {
    changeId: change.id,
    assetTag: change.assetTag,
    status: v.status,
    allowed: ALLOWED_ON_APPROVAL.has(v.status),
    headline: headlineFor(change, v, limits),
    limits,
    checks: v.results.map((r) => ({
      checkId: r.checkId,
      status: r.status,
      arithmetic: r.arithmetic,
      notes: r.notes,
      estimate: r.estimate,
      formulaVersion: r.formulaVersion,
      maths: mathsOf(r),
    })),
    engineVersion: v.engineVersion,
    computedAt: v.computedAt,
  };
}

/**
 * The answer when the input itself is unusable (no change recorded, malformed
 * JSON, a physically impossible value). Never a pass.
 */
export function inputProblem(changeId: string, assetTag: string, err: unknown, now: Date = new Date()): Assessment {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    changeId,
    assetTag,
    status: "NEEDS_DATA",
    allowed: false,
    headline: `${changeId}: ${msg}.`,
    limits: [],
    checks: [{ checkId: "INPUT", status: "NEEDS_DATA", arithmetic: [msg], notes: [], estimate: false, formulaVersion: "", maths: NO_MATHS }],
    engineVersion: "",
    computedAt: now.toISOString(),
  };
}

/** True for errors that describe bad input rather than a bug or an outage. */
export function isInputError(err: unknown): boolean {
  return err instanceof ChangeDataError || err instanceof EngineInputError;
}

/** Jira shows the validator message in a small dialog: keep it to the decisive lines. */
export const MAX_MESSAGE_LENGTH = 1000;

/**
 * The flag's first line: the decision in plain words, from the verdict and the limit it reports,
 * never anything the engine did not say. Jira's refusal flag is small, so this line carries it;
 * the trace follows.
 */
export function refusalLead(a: Assessment): string {
  if (a.checks.some((c) => c.checkId === "INPUT")) {
    return "Refused by Margin: the change on this work item cannot be read. Correct it in the Margin panel, then try again.";
  }
  const who = a.assetTag && a.assetTag !== "?" ? `${a.assetTag}'s change` : "This change";
  if (a.status === "NEEDS_DATA" && a.checks.some((c) => c.checkId === "UNITS")) {
    return `Refused by Margin: ${who} sets a value ten times or more off the plant record, so its unit may be wrong. Correct it in the Margin panel, then try again.`;
  }
  const b7 = a.checks.find((c) => c.checkId === "B7" && c.status === a.status);
  if (b7) {
    const others = (a.together ?? []).join(" and ");
    const hit = a.limits.find((l) => l.checkId === "B7");
    if (hit) {
      return `Refused by Margin: ${who} is allowed alone, but together with ${others}, already approved, it exceeds ${hit.name}, ${hit.value.toFixed(2)} ${hit.unit} against ${hit.limit.toFixed(2)} ${hit.unit}. Do not approve both.`;
    }
    return `Refused by Margin: ${who} is allowed alone, but cannot be approved together with ${others}, already approved. The reason is below.`;
  }
  if (a.status === "NEEDS_DATA") {
    return `Refused by Margin: ${who} cannot be confirmed with the data on record. Add the missing data in the Margin panel, then try again.`;
  }
  const over = a.limits.find((l) => l.exceeded);
  if (over) {
    return `Refused by Margin: ${who} exceeds ${over.name}, ${over.value.toFixed(2)} ${over.unit} against ${over.limit.toFixed(2)} ${over.unit}. Do not approve.`;
  }
  // No design pressure is passed: say what the refusing check found. An overdue
  // temporary change or a broken setpoint order is not a design limit exceeded.
  const why = a.checks.filter((c) => c.status === "BLOCK").map((c) => REFUSAL_WORDS[c.checkId]).filter((w): w is string => !!w);
  return `Refused by Margin: ${who} ${why.length ? why.join(", and ") : "breaks a design limit or rule"}. Do not approve.`;
}

/** The text Jira shows when it refuses the transition: the plain first line, a blank line, then the trace. */
export function refusalMessage(a: Assessment): string {
  const lines = [refusalLead(a), "", `Margin: ${a.status}. ${a.headline}`];
  // The checks that decided come first, so a long trace is never cut before the reason.
  const decided = a.checks.filter((c) => c.status === a.status);
  for (const c of [...decided, ...a.checks.filter((c) => c.status !== a.status)]) {
    if (c.status === "PASS") continue;
    lines.push(`${c.checkId} ${c.status}${c.estimate ? " (estimate)" : ""}:`);
    for (const step of c.arithmetic) lines.push(`  ${step}`);
  }
  const text = lines.join("\n");
  // The engine version says which rules gave the verdict, so a long trace is
  // cut before it, never the version line itself.
  const footer = a.engineVersion ? `\nEngine ${a.engineVersion}. Open the Margin panel for the full trace.` : "";
  if (text.length + footer.length <= MAX_MESSAGE_LENGTH) return text + footer;
  return `${text.slice(0, MAX_MESSAGE_LENGTH - footer.length - 1)}…${footer}`;
}

/**
 * One line for the approver: what to do now. Worded from the verdict and the
 * check that decided it, never from anything the engine did not say.
 */
export function nextStep(a: Assessment): string {
  const worst = a.checks.filter((c) => c.status === a.status);
  const ids = new Set(worst.map((c) => c.checkId));
  switch (a.status) {
    case "BLOCK":
      if (ids.has("B7")) {
        const others = (a.together ?? []).join(" and ");
        return `Do not approve. Alone it holds; with ${others} already approved it does not. Change this proposal so both hold, or take ${others} out of force first.`;
      }
      if (ids.has("C3") && !ids.has("C2") && !ids.has("C5")) {
        return "Do not approve. The protection layers are out of order: restore operating < alarm < trip < relief set ≤ design (see the arithmetic for which pair), then save it again in the Margin panel.";
      }
      if (ids.has("C6") && ids.size === 1) {
        return "Do not approve. Closed in and warmed, the trapped liquid can pass design pressure: add thermal relief (and list \"thermal expansion\" in the relief basis), or show the section cannot be closed in, then save it again.";
      }
      if (ids.has("C4")) {
        return "Do not approve. The temporary change is past its approved end date: take it out, or renew it through a new MOC with a new end date.";
      }
      if (worst.some((c) => c.estimate)) {
        return "Do not approve. Change the proposal so it stays below the limit, or attach the vendor curve's shutoff head (this verdict rests on an estimate), then save it again in the Margin panel.";
      }
      return "Do not approve. Change the proposal so it stays below the limit, or take the limit itself through a design review, then save it again in the Margin panel.";
    case "NEEDS_DATA":
      if (ids.has("B7")) {
        return `Settle this change with ${(a.together ?? []).join(" and ")}, already approved on the same equipment: they cannot be confirmed together (see the arithmetic for what is missing or contradicts).`;
      }
      if (ids.has("INPUT")) return "Record or correct the change in the Margin panel (Edit change); it is checked again when saved.";
      if (ids.has("UNITS")) {
        return "Check the unit of the value named above and correct it in the Margin panel (Edit change). If it is right, correct the plant register first; the change is checked again when saved.";
      }
      if (worst.some((c) => c.checkId === "C4" && c.arithmetic.some((l) => l.includes("no expiry on record")))) {
        return ids.size === 1
          ? "Add the approved end date of this temporary change in the Margin panel (Edit change), then save; it is checked again when saved."
          : "Add the approved end date of this temporary change, and the other missing data named above, in the Margin panel, then save; it is checked again when saved.";
      }
      return "Add the missing data in the Margin panel (for example the vendor shutoff head, or the vendor flow at relieving pressure), then save; it is checked again when saved.";
    case "NEEDS_MOC": {
      const carried = a.limits.find((l) => l.carriedBy);
      if (carried) {
        return `Approval may proceed only as an MOC review that confirms ${carried.carriedBy}'s relief basis: this change goes past the ${carried.name} and relies on that valve. The result stays in the history.`;
      }
      if (ids.has("C2")) {
        return "Approval may proceed only as an MOC review that confirms the pump's shutoff head: this change leaves the pressure close to a design pressure (see C2). The result stays in the history.";
      }
      return "Approval may proceed: this work item is the MOC review for a change that is not like for like. The result stays in the history.";
    }
    case "PASS":
      return "Approval may proceed: every limit checked holds.";
  }
}
