/**
 * The one limit line a verdict is read by: what the explorer's limit bar, and
 * any screen with room for a single bar, shows. Pure. It picks one of the
 * lines the engine returned and computes no number of its own.
 */

import type { Assessment, LimitLine } from "./verdict.ts";

/** A limit line with what its own check said, so an estimate the engine could not confirm is never drawn as "within". */
export interface GoverningLimit extends LimitLine {
  check?: { status: Assessment["status"]; estimate: boolean };
}

/** The share of the limit used. A limit of zero or less leaves no headroom at all. */
const used = (l: LimitLine) => (l.limit > 0 ? l.value / l.limit : Infinity);

/**
 * The first line over its limit, a refused one before one a relief valve
 * carries; with none over, the line with the least headroom; null when the
 * verdict compared nothing with a limit (a clock, a setpoint order, an input).
 */
export function governingLimit(a: Assessment): GoverningLimit | null {
  const over = a.limits.filter((l) => l.exceeded);
  const line = over.find((l) => !l.carriedBy) ?? over[0] ?? a.limits.reduce<LimitLine | null>((best, l) => (best && used(best) >= used(l) ? best : l), null);
  if (!line) return null;
  const check = a.checks.find((c) => c.checkId === line.checkId);
  return { ...line, ...(check ? { check: { status: check.status, estimate: check.estimate } } : {}) };
}
