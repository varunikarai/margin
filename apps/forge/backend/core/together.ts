/**
 * A change checked together with the changes already approved on the same
 * pressure path (B7, the engine's evaluateJoint). Two changes can each pass
 * against the plant record and still exceed a limit once both are in the
 * plant: the second one is refused, with the arithmetic of both.
 *
 * Counted: every other change of the project the in-force ledger holds
 * (core/ledger.ts): approved or being approved at this moment, implemented,
 * extended and back in review, or closed as permanent while the register does
 * not show it yet; and, from before the ledger, any open item in Approved or
 * Implemented (PSSR). Pure: the caller finds them (backend/approved.ts), and
 * the record keeps the ones that counted, so a replay needs nothing else.
 */

import { type Change, type Equipment, type JointVerdict, type Status, DEFAULT_CONFIG, STATUS_SEVERITY, evaluateJoint, pressurePath } from "@margin/engine";
import { parseChange } from "./change.ts";
import { NO_MATHS, mathsOf } from "./maths.ts";
import { type Assessment, type CheckLine, type LimitLine, ALLOWED_ON_APPROVAL, isInputError } from "./verdict.ts";

export const TOGETHER = "B7";

/** An approved change that counted in a joint check: its work item key and its change JSON as read. */
export interface ApprovedChange {
  id: string;
  change: unknown;
}

export interface Together {
  assessment: Assessment;
  /** The approved changes on this change's pressure path, as read: what the record keeps. Empty when none counted. */
  counted: ApprovedChange[];
}

const list = (ids: string[]) => (ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}` : (ids[0] ?? ""));

/** The verdict with the joint line added: the worse of the two statuses, and the joint headline when it is the worse. */
function add(a: Assessment, line: CheckLine, ids: string[], headline: string, limits: LimitLine[]): Assessment {
  const worse = STATUS_SEVERITY[line.status] > STATUS_SEVERITY[a.status];
  const status: Status = worse ? line.status : a.status;
  return {
    ...a,
    status,
    allowed: ALLOWED_ON_APPROVAL.has(status),
    headline: worse ? headline : a.headline,
    limits: worse ? [...limits, ...a.limits] : a.limits,
    checks: [...a.checks, line],
    together: ids,
  };
}

/** The joint verdict as one check line: its own lines, then the arithmetic of the run that decided it. */
function lineOf(j: JointVerdict): { line: CheckLine; limits: LimitLine[]; headline: (tag: string) => string } {
  const decided = j.status === "PASS" ? undefined : j.runs.find((r) => r.result.status === j.status);
  const names = list(j.contributing);
  const line: CheckLine = {
    checkId: TOGETHER,
    status: j.status,
    arithmetic: [...j.arithmetic, ...(decided ? decided.result.arithmetic : [])],
    notes:
      j.status === "PASS"
        ? []
        : j.status === "NEEDS_MOC"
          ? [`${names} ${j.contributing.length > 1 ? "are" : "is"} approved and not yet closed. The MOC review must cover the combined state above.`, ...(decided?.result.notes ?? [])]
          : [`${names} ${j.contributing.length > 1 ? "are" : "is"} approved and not yet closed. Change this proposal so both hold, or take ${names} out of force first.`],
    estimate: decided?.result.estimate ?? false,
    formulaVersion: j.formulaVersion,
    maths: decided ? mathsOf(decided.result) : { ...NO_MATHS, formula: "the pressure checks (C2, C3, C5, C6) on every approved change of this pressure path at once" },
  };
  const hit = decided?.result.limitHit;
  const limits: LimitLine[] = hit
    ? [{ checkId: TOGETHER, name: hit.name, value: hit.value.value, limit: hit.limit.value, unit: hit.limit.unit, exceeded: true }]
    : [];
  const headline = (tag: string) => {
    const head = `${tag} together with ${names}, already approved`;
    if (j.conflicts.length > 0) return `${head}: ${j.conflicts[0]}.`;
    if (hit) return `${head}: ${decided!.result.checkId} ${hit.value.value.toFixed(2)} ${hit.value.unit} ≥ ${hit.name} ${hit.limit.value.toFixed(2)} ${hit.limit.unit}.`;
    return `${head}: ${decided?.result.checkId ?? "the pressure checks"} ${j.status}.`;
  };
  return { line, limits, headline };
}

/**
 * `own` is the change's own verdict. A change it already refuses is returned
 * as it is: it needs fixing whatever else is approved. An approved change on
 * this path that cannot be read makes the answer NEEDS_DATA, never a pass.
 */
export function withApproved(own: Assessment, raw: unknown, approved: readonly ApprovedChange[], plant: Equipment[]): Together {
  const alone: Together = { assessment: own, counted: [] };
  if (!own.allowed || approved.length === 0) return alone;
  const candidate = parseChange(own.changeId, raw);
  const path = new Set(pressurePath(candidate.assetTag, plant));
  const open: Change[] = [];
  const counted: ApprovedChange[] = [];
  const unreadable: string[] = [];
  for (const o of approved) {
    if (o.id === candidate.id || o.change === undefined || o.change === null) continue;
    try {
      const c = parseChange(o.id, o.change);
      if (!path.has(c.assetTag)) continue;
      open.push(c);
      counted.push(o);
    } catch (err) {
      if (!isInputError(err)) throw err;
      const tag = (o.change as { assetTag?: unknown }).assetTag;
      if (typeof tag === "string" && !path.has(tag.trim())) continue;
      unreadable.push(o.id);
      counted.push(o);
    }
  }
  if (counted.length === 0) return alone;
  const ids = counted.map((c) => c.id).sort();
  const cannot = (why: string): Together => {
    const line: CheckLine = { checkId: TOGETHER, status: "NEEDS_DATA", arithmetic: [why], notes: [`Correct ${list(ids)}, then run the check again.`], estimate: false, formulaVersion: "", maths: NO_MATHS };
    return { assessment: add(own, line, ids, `${candidate.assetTag} together with ${list(ids)}, already approved: ${why}.`, []), counted };
  };
  if (unreadable.length > 0) return cannot(`the change recorded on ${list(unreadable.sort())} cannot be read, so the two cannot be checked together`);
  let j: JointVerdict;
  try {
    j = evaluateJoint(candidate, open, plant, DEFAULT_CONFIG, new Date(own.computedAt));
  } catch (err) {
    if (!isInputError(err)) throw err;
    return cannot(err instanceof Error ? err.message : String(err));
  }
  const { line, limits, headline } = lineOf(j);
  return { assessment: add(own, line, ids, headline(candidate.assetTag), limits), counted };
}
