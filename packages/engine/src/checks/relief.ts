/**
 * Can the relief valve on record carry a blocked outlet from this pump? The
 * rule C5 reports, and the one C2 asks before it refuses an item whose design
 * pressure the pump can exceed (C2-1.3.0). One copy, so the two checks cannot
 * disagree. Derivation: docs/ENGINEERING-BASIS.md#c5.
 */

import { type Change, type CheckResult, type Equipment, type Measured, type Status, type TextInput, EngineInputError } from "../contracts.ts";
import { type Quantity, DIM, compare, fmt, q, sameDim, to } from "../units.ts";

/**
 * Values within one part in 10^9 of the limit count as AT the limit, which is
 * a BLOCK. This removes floating-point noise and always errs conservative.
 */
export const LIMIT_REL_TOL = 1e-9;

export const toQ = (m: Measured): Quantity => q(m.value, m.unit);

export function atOrAbove(value: Quantity, limit: Quantity): boolean {
  compare(value, limit); // dimension guard
  return value.si >= limit.si * (1 - LIMIT_REL_TOL);
}

export function above(value: Quantity, limit: Quantity): boolean {
  compare(value, limit);
  return value.si > limit.si * (1 + LIMIT_REL_TOL);
}

/** `blocked outlet: P-101`, with case and all spacing ignored. A bare "blocked outlet" never matches. */
export function coversBlockedOutlet(scenarios: readonly string[], pumpTag: string): boolean {
  const want = `blockedoutlet:${pumpTag}`.replace(/\s+/g, "").toLowerCase();
  return scenarios.some((s) => s.replace(/\s+/g, "").toLowerCase() === want);
}

export interface ItemResult {
  status: Status;
  line: string;
  note?: string;
  limitHit?: CheckResult["limitHit"];
  /** Covered and set right, but the only flow is the record's, a lower bound once the change is in. */
  staleFlow?: true;
}

/**
 * The pump fields whose increase gives more flow at the relieving pressure: the
 * first three raise the curve; a higher suction pressure or a denser liquid
 * leaves less head to make up, (P_relieving - P_s) / (rho g), so the pump runs
 * further out on the same curve (C5-1.2.0).
 */
export const FLOW_FIELDS = ["impellerDiameter", "speed", "shutoffHead", "suctionPressureMax", "densityMax"] as const;

/**
 * Whether the change can raise the pump's flow at the relieving pressure: any of
 * the fields above higher than on record. A value that cannot be compared with
 * the record counts as raising it.
 */
export function raisesFlow(change: Change, pump: Equipment): boolean {
  return FLOW_FIELDS.some((k) => {
    if (!(k in change.newSpec)) return false;
    const next = change.newSpec[k] as Measured | undefined;
    const rec = pump.design[k];
    try {
      if (!next || !rec || typeof next.value !== "number") return true;
      const a = toQ(rec);
      const b = toQ(next);
      return !sameDim(a.dim, b.dim) || b.si > a.si;
    } catch {
      return true;
    }
  });
}

/**
 * The flow the change gives, if any. One that is not a finite number with a
 * known unit is refused, as C2 refuses its other fields: dropped, the flow on
 * record would be credited in its place (250 typed with no unit for 180).
 */
function givenFlow(change: Change, pump: Equipment): Measured | undefined {
  const raw = change.newSpec["flowAtRelievingPressure"];
  if (raw === undefined) return undefined;
  const m = raw as Partial<Measured> | null;
  if (m === null || typeof m !== "object" || typeof m.value !== "number" || typeof m.unit !== "string") {
    throw new EngineInputError(`${pump.tag}: new flowAtRelievingPressure must be a number with a unit, got ${JSON.stringify(raw)}`);
  }
  try {
    q(m.value, m.unit);
  } catch (e) {
    throw new EngineInputError(`${pump.tag}: new flowAtRelievingPressure: ${(e as Error).message}`);
  }
  return m as Measured;
}

/**
 * The pump's flow at the relieving pressure. The change's own value when it
 * gives one. Otherwise the value on record, which is an upper bound while the
 * change does not raise the flow (a trim, a lower speed, no hydraulic change)
 * and only a lower bound when it does (C5-1.1.0, C5-1.2.0). A lower bound can still show
 * the valve undersized, never that it is large enough.
 */
function flowInput(change: Change, pump: Equipment): { m?: Measured; lowerBound: boolean; given?: Measured } {
  const fresh = givenFlow(change, pump);
  const rec = pump.design["flowAtRelievingPressure"];
  if (fresh) {
    const given: Measured = { ...fresh, source: fresh.source ?? "USER" };
    // A change that only raises the flow cannot bring it below the record: a typed
    // 1.5 for 15 m3/h would be credited in full. The record stays the lower bound.
    if (rec && raisesFlow(change, pump) && !lowersFlow(change, pump) && belowRecord(given, rec)) {
      return { m: rec, lowerBound: true, given };
    }
    return { m: given, lowerBound: false };
  }
  return rec ? { m: rec, lowerBound: raisesFlow(change, pump) } : { lowerBound: false };
}

/** Whether the change lowers any flow field below the record; a value that cannot be compared does not count. */
export function lowersFlow(change: Change, pump: Equipment): boolean {
  return FLOW_FIELDS.some((k) => {
    if (!(k in change.newSpec)) return false;
    const next = change.newSpec[k] as Measured | undefined;
    const rec = pump.design[k];
    try {
      if (!next || !rec || typeof next.value !== "number") return false;
      const a = toQ(rec);
      const b = toQ(next);
      return sameDim(a.dim, b.dim) && b.si < a.si;
    } catch {
      return false;
    }
  });
}

/**
 * A given flow above zero and below the flow on record, in the same dimension. Zero says the
 * shutoff is below the relieving pressure and is taken as given; a negative one is refused
 * where it is compared.
 */
function belowRecord(given: Measured, rec: Measured): boolean {
  try {
    const g = toQ(given);
    const r = toQ(rec);
    return sameDim(g.dim, r.dim) && g.si > 0 && g.si < r.si;
  } catch {
    return false;
  }
}

/**
 * One downstream item the pump can now push to or above its design pressure.
 * PASS: a relief valve set at or below design, sized for "blocked outlet:
 * <pump>", with enough capacity. `head` opens the line; the inputs read are
 * written to `inputs` and `textInputs`.
 */
export function blockedOutletRelief(
  ctx: { change: Change; plant: Equipment[]; pump: Equipment; eq: Equipment; designPressure: Quantity; head: string },
  inputs: Record<string, Measured>,
  textInputs: Record<string, TextInput>,
): ItemResult {
  const { change, plant, pump, eq, designPressure: pd, head } = ctx;
  const tag = eq.tag;
  const basis = eq.reliefBasis;
  if (!basis || !basis.psvTag) {
    textInputs[`${tag}.reliefBasis`] = { value: "no relief device on record" };
    return {
      status: "BLOCK",
      line: `${head} ${tag} has no relief device on record.`,
      note: `${tag}: credible overpressure with no relief device. Relief review required.`,
    };
  }
  const psv = plant.find((e) => e.tag === basis.psvTag);
  const setP = psv?.design["setPressure"];
  if (!psv || !setP) {
    return {
      status: "NEEDS_DATA",
      line: `${head} ${basis.psvTag}: ${psv ? "no set pressure on record" : "not in the plant model"}.`,
      note: `Add ${basis.psvTag} and its set pressure.`,
    };
  }
  inputs[`${psv.tag}.setPressure`] = setP;
  if (above(toQ(setP), pd)) {
    return {
      status: "BLOCK",
      line: `${head} ${psv.tag} set ${fmt(toQ(setP), "barg")} > design ${fmt(pd, "barg")} → set pressure must not exceed design pressure.`,
      limitHit: {
        name: `${tag} design pressure (${psv.tag} set pressure)`,
        limit: { value: to(pd, "barg"), unit: "barg" },
        value: { value: to(toQ(setP), "barg"), unit: "barg" },
      },
    };
  }
  // The scenarios the relief device was sized for, as recorded: listed as
  // an input, not echoed in the line.
  textInputs[`${tag}.reliefBasis.scenariosCovered`] = {
    value: basis.scenariosCovered.length > 0 ? basis.scenariosCovered.join("; ") : "none on record",
    ref: `relief basis of ${psv.tag}`,
  };
  if (!coversBlockedOutlet(basis.scenariosCovered, pump.tag)) {
    const n = basis.scenariosCovered.length;
    return {
      status: "BLOCK",
      line: `${head} ${psv.tag} relief basis (${n} scenario${n === 1 ? "" : "s"} on record) does not list "blocked outlet: ${pump.tag}" → relief basis invalidated.`,
      note: `${psv.tag} was never checked for blocked outlet from ${pump.tag}. Relief review required before this change.`,
    };
  }
  const cap = psv.design["ratedCapacity"];
  const flow = flowInput(change, pump);
  if (!cap || !flow.m) {
    const missing = [!cap ? `${psv.tag}.ratedCapacity` : "", !flow.m ? `${pump.tag} flow at relieving pressure` : ""].filter(Boolean);
    return {
      status: "NEEDS_DATA",
      line: `${head} Scenario covered by ${psv.tag}; missing ${missing.join(" and ")}.`,
      note: `Add ${missing.join(" and ")} (PSV datasheet, vendor curve) to compare capacity.`,
    };
  }
  inputs[`${psv.tag}.ratedCapacity`] = cap;
  inputs[`${pump.tag}.flowAtRelievingPressure`] = flow.m;
  const qCap = toQ(cap);
  const qFlow = toQ(flow.m);
  if (!sameDim(qCap.dim, DIM.volumeFlow) || !sameDim(qFlow.dim, DIM.volumeFlow)) {
    return { status: "NEEDS_DATA", line: `${head} Capacity and flow must both be volumetric flows (e.g. m3/h).` };
  }
  // No pump delivers a negative flow and no relief valve has a capacity of
  // zero or less: a sign slip would read an undersized valve as "OK". Zero
  // flow is real (shutoff below the relieving pressure) and stays valid.
  if (qFlow.si < 0) {
    throw new EngineInputError(`${pump.tag}: flow at relieving pressure cannot be negative (${fmt(qFlow, "m3/h", 2)})`);
  }
  if (qCap.si <= 0) {
    throw new EngineInputError(`${psv.tag}: rated capacity must be positive (${fmt(qCap, "m3/h", 2)})`);
  }
  if (above(qFlow, qCap)) {
    return {
      status: "BLOCK",
      line: `${head} Q_pump ${fmt(qFlow, "m3/h", 2)} > ${psv.tag} rated ${fmt(qCap, "m3/h", 2)} → relief valve undersized for this scenario.`,
      limitHit: {
        name: `${psv.tag} rated capacity`,
        limit: { value: to(qCap, "m3/h"), unit: "m3/h" },
        value: { value: to(qFlow, "m3/h"), unit: "m3/h" },
      },
    };
  }
  if (flow.lowerBound && flow.given) {
    const given = fmt(toQ(flow.given), "m3/h", 2);
    return {
      status: "NEEDS_DATA",
      line: `${head} Scenario covered by ${psv.tag}, but the Q_pump given, ${given}, is below ${fmt(qFlow, "m3/h", 2)} on record, and this change only raises the flow; the record is a lower bound against rated ${fmt(qCap, "m3/h", 2)}.`,
      note: `Check ${pump.tag} flow at relieving pressure: ${given} is below the ${fmt(qFlow, "m3/h", 2)} on record, and nothing in this change lowers it.`,
      staleFlow: true,
    };
  }
  if (flow.lowerBound) {
    return {
      status: "NEEDS_DATA",
      line: `${head} Scenario covered by ${psv.tag}, but Q_pump ${fmt(qFlow, "m3/h", 2)} on record is from before this change, which raises it, so it is only a lower bound against rated ${fmt(qCap, "m3/h", 2)}.`,
      note: `Add ${pump.tag} flow at relieving pressure with this change in (from the vendor curve) to compare it with ${psv.tag}'s capacity.`,
      staleFlow: true,
    };
  }
  return {
    status: "PASS",
    line: `${head} Scenario covered by ${psv.tag}: Q_pump ${fmt(qFlow, "m3/h", 2)} ≤ rated ${fmt(qCap, "m3/h", 2)} → OK.`,
  };
}
