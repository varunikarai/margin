import {
  type Change,
  type Check,
  type CheckResult,
  type EngineConfig,
  type Equipment,
  type Status,
  type Verdict,
  DEFAULT_CONFIG,
  EngineInputError,
  STATUS_SEVERITY,
} from "./contracts.ts";
import { C1 } from "./checks/c1-rik.ts";
import { C2 } from "./checks/c2-shutoff.ts";
import { C3 } from "./checks/c3-setpoints.ts";
import { C4 } from "./checks/c4-clock.ts";
import { C5 } from "./checks/c5-relief.ts";
import { C6 } from "./checks/c6-thermal.ts";
import { parseInstant } from "./time.ts";

export * from "./contracts.ts";
export * as units from "./units.ts";
export { C1, classify as classifyReplacement } from "./checks/c1-rik.ts";
export { C2, shutoffDischarge, estimateShutoffHead, exceedProbability, SHUTOFF_HEAD_TOLERANCE } from "./checks/c2-shutoff.ts";
export { C3, C3_SIMMER_FRACTION } from "./checks/c3-setpoints.ts";
export { C4, C4_WARNING_DAYS, parseExpiry } from "./checks/c4-clock.ts";
export { C5, coversBlockedOutlet } from "./checks/c5-relief.ts";
export { C6 } from "./checks/c6-thermal.ts";

export const ENGINE_VERSION = "0.1.0";

/** Registered checks, in report order. */
export const CHECKS: readonly Check[] = [C1, C2, C3, C4, C5, C6];

/** The engine: a pure function. No I/O, no clock beyond the timestamp, no LLM. */
export function evaluate(
  change: Change,
  plant: Equipment[],
  config: EngineConfig = DEFAULT_CONFIG,
  checks: readonly Check[] = CHECKS,
  now: Date = config.now !== undefined ? evaluationTime(config.now) : new Date(),
): Verdict {
  if (Number.isNaN(now.getTime())) throw new EngineInputError(`now is not a valid time: ${String(config.now)}`);
  // One clock for the whole verdict: every check gets the same instant.
  const cfg: EngineConfig = { ...config, now: now.toISOString() };
  const results = checks.filter((c) => c.appliesTo(change, plant)).map((c) => c.run(change, plant, cfg));
  // A verdict with no check run is never a PASS: the asset is unknown (or
  // nothing applies), so the change cannot be shown to be within its limits.
  if (results.length === 0) results.push(nothingChecked(change, plant));
  const status = results.reduce<Status>(
    (worst, r) => (STATUS_SEVERITY[r.status] > STATUS_SEVERITY[worst] ? r.status : worst),
    "PASS",
  );
  return {
    changeId: change.id,
    status,
    results,
    computedAt: now.toISOString(),
    engineVersion: ENGINE_VERSION,
  };
}

/**
 * The clock from config.now: ISO 8601 with a UTC offset. A time with no offset
 * is refused, not read in this server's time zone (basis C4).
 */
function evaluationTime(text: string): Date {
  const d = parseInstant(text);
  if (d === undefined) throw new EngineInputError(`now has no UTC offset (Z or ±HH:MM), so it names no instant: ${JSON.stringify(text)}`);
  return d;
}

export const NO_CHECK_ID = "INPUT";

function nothingChecked(change: Change, plant: Equipment[]): CheckResult {
  const known = plant.some((e) => e.tag === change.assetTag);
  const norm = (t: string) => t.trim().toUpperCase();
  const near = plant.filter((e) => norm(e.tag) === norm(change.assetTag)).map((e) => e.tag);
  const arithmetic = known
    ? [`No check applies to this change on ${change.assetTag}, so nothing was verified.`]
    : [`${JSON.stringify(change.assetTag)} is not in the plant model, so no check could run.`];
  const notes = near.length > 0 ? [`Did you mean ${near.join(" or ")}? Tags must match exactly.`] : [];
  return {
    checkId: NO_CHECK_ID,
    status: "NEEDS_DATA",
    inputs: {},
    outputs: {},
    formula: "",
    formulaVersion: ENGINE_VERSION,
    arithmetic,
    estimate: false,
    citations: [],
    notes,
  };
}
export {
  type JointRun,
  type JointVerdict,
  JOINT_CHECKS,
  JOINT_VERSION,
  evaluateJoint,
  pressurePath,
  sameValue,
} from "./joint.ts";
