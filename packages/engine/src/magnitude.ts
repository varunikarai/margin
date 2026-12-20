/**
 * The ten-times guard: a new value ten times or more away from the plant
 * record reads as a unit slip (specific gravity typed as kg/m3, psi typed as
 * barg), so the change cannot pass until the value or the record is corrected.
 * Compared in absolute SI, so gauge and °C offsets cannot raise a false alarm
 * and a value restated in another unit is not one.
 * Rule and limits: docs/ENGINEERING-BASIS.md#input-guard.
 */

import type { Change, Equipment, Measured } from "./contracts.ts";
import { type Quantity, ATM_PA, q, sameDim } from "./units.ts";

/** Its own id, not INPUT: the change can be read and the other checks ran on it as given. */
export const MAGNITUDE_ID = "UNITS";
export const MAGNITUDE_VERSION = "M-1.0.0";
/** How many times off the record counts as a unit slip. */
export const MAGNITUDE_FACTOR = 10;
/**
 * Ten times exactly counts, and the conversion to SI must not decide it: 21 mm
 * to 210 mm is 9.999999999999998 in floating point. Same one part in 10^9 as the checks.
 */
const REL_TOL = 1e-9;
const tenTimesUp = (ratio: number): boolean => ratio >= MAGNITUDE_FACTOR * (1 - REL_TOL);
const tenTimesDown = (ratio: number): boolean => ratio <= (1 / MAGNITUDE_FACTOR) * (1 + REL_TOL);

const GAUGE_UNITS: ReadonlySet<string> = new Set(["barg", "kPag", "psig"]);
/** Gauge fields where a lower value lowers the pressure a check computes (C2 suction, C6 closed in). */
const LOWER_IS_RISKIER: ReadonlySet<string> = new Set(["suctionPressureMax", "blockedInPressure"]);

function isMeasured(v: unknown): v is Measured {
  return typeof v === "object" && v !== null && typeof (v as Measured).value === "number" && typeof (v as Measured).unit === "string";
}

/**
 * Two gauge values compared as gauge, where the absolute comparison hides a
 * unit slip: 1.5 barg → 0.15 barg (MPa typed as barg) is only 2.2 times in
 * absolute terms. Only from a record of at least 1 barg, upward for any field
 * (psi typed as barg) and downward only where lower is the riskier way.
 */
function gaugeShift(field: string, a: Measured, b: Measured, qa: Quantity, qb: Quantity): string | undefined {
  if (!GAUGE_UNITS.has(a.unit) || !GAUGE_UNITS.has(b.unit)) return undefined;
  const ga = qa.si - ATM_PA;
  const gb = qb.si - ATM_PA;
  if (ga < 1e5 || gb <= 0) return undefined;
  const g = gb / ga;
  if (tenTimesUp(g)) return `about ${Math.round(g)} times larger as gauge pressure`;
  if (tenTimesDown(g) && LOWER_IS_RISKIER.has(field)) return `about ${Math.round(1 / g)} times smaller as gauge pressure`;
  return undefined;
}

/** How far `next` is from `record`, in words, when it is ten times or more; undefined when it is not (or cannot be compared). */
export function magnitudeShift(field: string, record: unknown, next: unknown): string | undefined {
  if (!isMeasured(record) || !isMeasured(next)) return undefined;
  let qa: Quantity;
  let qb: Quantity;
  try {
    qa = q(record.value, record.unit);
    qb = q(next.value, next.unit);
  } catch {
    return undefined; // an unknown unit is refused by the check that reads the value
  }
  if (!sameDim(qa.dim, qb.dim) || qa.si <= 0 || qb.si <= 0) return undefined;
  const ratio = qb.si / qa.si;
  if (tenTimesUp(ratio)) return `about ${Math.round(ratio)} times larger`;
  if (tenTimesDown(ratio)) return `about ${Math.round(1 / ratio)} times smaller`;
  return gaugeShift(field, record, next, qa, qb);
}

export interface MagnitudeSuspect {
  field: string;
  record: Measured;
  proposed: Measured;
  how: string;
}

/** Every value the change sets that is ten times or more away from the same field on the asset's record. */
export function magnitudeSuspects(change: Change, plant: Equipment[]): MagnitudeSuspect[] {
  const asset = plant.find((e) => e.tag === change.assetTag);
  if (!asset) return [];
  const out: MagnitudeSuspect[] = [];
  // Both places, each value on its own: C2 and C6 read newSpec, C3 takes the setpoint first, so
  // neither may hide the other. A field off in both is named once.
  for (const [field, v] of [...Object.entries(change.newSpec), ...Object.entries(change.proposedSetpoints ?? {})]) {
    if (out.some((s) => s.field === field)) continue;
    const record = Object.hasOwn(asset.design, field) ? asset.design[field] : undefined;
    const how = magnitudeShift(field, record, v);
    if (how) out.push({ field, record: record!, proposed: v as Measured, how });
  }
  return out;
}
