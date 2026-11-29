import {
  type Change,
  type Check,
  type EngineConfig,
  type Equipment,
  type Status,
  type Verdict,
  DEFAULT_CONFIG,
  STATUS_SEVERITY,
} from "./contracts.ts";
import { C1 } from "./checks/c1-rik.ts";
import { C2 } from "./checks/c2-shutoff.ts";

export * from "./contracts.ts";
export * as units from "./units.ts";
export { C1, classify as classifyReplacement } from "./checks/c1-rik.ts";
export { C2, shutoffDischarge, estimateShutoffHead } from "./checks/c2-shutoff.ts";

export const ENGINE_VERSION = "0.1.0";

/** Registered checks. C3, C4, C5, C6 join here as they land. */
export const CHECKS: readonly Check[] = [C1, C2];

/** The engine: a pure function. No I/O, no clock beyond the timestamp, no LLM. */
export function evaluate(
  change: Change,
  plant: Equipment[],
  config: EngineConfig = DEFAULT_CONFIG,
  checks: readonly Check[] = CHECKS,
  now: Date = new Date(),
): Verdict {
  const results = checks.filter((c) => c.appliesTo(change, plant)).map((c) => c.run(change, plant, config));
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
