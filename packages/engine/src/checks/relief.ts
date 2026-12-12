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

function above(value: Quantity, limit: Quantity): boolean {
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
}

function flowInput(change: Change, pump: Equipment): { m?: Measured; fromRecord: boolean } {
  const fresh = change.newSpec["flowAtRelievingPressure"] as Measured | undefined;
  if (fresh && typeof fresh === "object" && typeof fresh.value === "number" && typeof fresh.unit === "string") {
    return { m: { ...fresh, source: fresh.source ?? "USER" }, fromRecord: false };
  }
  const rec = pump.design["flowAtRelievingPressure"];
  return rec ? { m: rec, fromRecord: true } : { fromRecord: false };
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
  const changesHydraulics = "impellerDiameter" in change.newSpec || "speed" in change.newSpec || "shutoffHead" in change.newSpec;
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
  const recordNote =
    flow.fromRecord && changesHydraulics
      ? `${pump.tag} flow at relieving pressure is the design-record value; confirm it from the vendor curve for the new impeller or speed.`
      : undefined;
  if (above(qFlow, qCap)) {
    return {
      status: "BLOCK",
      line: `${head} Q_pump ${fmt(qFlow, "m3/h", 2)} > ${psv.tag} rated ${fmt(qCap, "m3/h", 2)} → relief valve undersized for this scenario.`,
      limitHit: {
        name: `${psv.tag} rated capacity`,
        limit: { value: to(qCap, "m3/h"), unit: "m3/h" },
        value: { value: to(qFlow, "m3/h"), unit: "m3/h" },
      },
      ...(recordNote ? { note: recordNote } : {}),
    };
  }
  return {
    status: "PASS",
    line: `${head} Scenario covered by ${psv.tag}: Q_pump ${fmt(qFlow, "m3/h", 2)} ≤ rated ${fmt(qCap, "m3/h", 2)} → OK.`,
    ...(recordNote ? { note: recordNote } : {}),
  };
}
