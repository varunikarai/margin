/**
 * C5: relief basis.
 *
 * After a pump change, can a downstream item now be overpressured by a
 * scenario its relief device was never designed for? Protection by design
 * (shutoff below design pressure) is the usual reason "blocked outlet" is left
 * out of a relief basis. When the change pushes the shutoff pressure to or
 * above the design pressure, that protection is gone and the relief basis must
 * cover "blocked outlet: <pump>" with enough capacity.
 *
 * C5 takes p_max from C2 (same inputs, same arithmetic). It never sizes a
 * relief valve and never claims what happens to the equipment: it says the
 * relief basis no longer covers a credible scenario.
 * Derivation and cases: docs/ENGINEERING-BASIS.md#c5.
 */

import {
  type Change,
  type Check,
  type CheckResult,
  type EngineConfig,
  type Equipment,
  type Measured,
  type Status,
  type TextInput,
  EngineInputError,
  STATUS_SEVERITY,
} from "../contracts.ts";
import { C2 } from "./c2-shutoff.ts";
import { type Quantity, DIM, compare, fmt, q, sameDim, to } from "../units.ts";

export const C5_ID = "C5";
export const C5_VERSION = "C5-1.0.1";
export const C5_FORMULA =
  "p_max ≥ P_design  ⇒  relief basis must list 'blocked outlet: <pump>'  ∧  Q_pump(relieving) ≤ Q_rated(PSV);  P_set ≤ P_design";

/** Same tolerance as C2: within one part in 10^9 of the limit counts as at the limit. */
const LIMIT_REL_TOL = 1e-9;

const CITATIONS = [
  "API Standard 521, pressure-relieving and depressuring systems (blocked outlet scenario)",
  "ASME BPVC overpressure protection: set pressure not above design pressure (single valve)",
];

const toQ = (m: Measured): Quantity => q(m.value, m.unit);

function atOrAbove(value: Quantity, limit: Quantity): boolean {
  compare(value, limit);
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

interface ItemResult {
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

export const C5: Check = {
  id: C5_ID,
  version: C5_VERSION,
  title: "Relief basis still covers the credible scenarios",

  appliesTo(change, plant) {
    return C2.appliesTo(change, plant);
  },

  run(change: Change, plant: Equipment[], config: EngineConfig): CheckResult {
    const pump = plant.find((e) => e.tag === change.assetTag)!;
    const c2 = C2.run(change, plant, config);
    const pOut = c2.outputs["shutoffDischargePressure"];
    const inputs: Record<string, Measured> = {};
    const textInputs: Record<string, TextInput> = {};
    const base = (status: Status, arithmetic: string[], notes: string[], extra: Partial<CheckResult> = {}): CheckResult => ({
      checkId: C5_ID,
      status,
      inputs,
      textInputs,
      outputs: pOut ? { shutoffDischargePressure: pOut } : {},
      formula: C5_FORMULA,
      formulaVersion: C5_VERSION,
      arithmetic,
      estimate: c2.estimate,
      citations: CITATIONS,
      notes,
      ...extra,
    });

    if (!pOut) {
      return base("NEEDS_DATA", [`${pump.tag}: no shutoff pressure from C2, so the relief basis cannot be checked.`], [
        "Complete the data C2 asks for, then re-run.",
      ]);
    }
    const pMax = q(pOut.value, pOut.unit);
    const est = c2.estimate ? " (estimate)" : "";
    const changesHydraulics = "impellerDiameter" in change.newSpec || "speed" in change.newSpec || "shutoffHead" in change.newSpec;

    const items: ItemResult[] = [];
    const downstream = pump.downstream ?? [];
    if (downstream.length === 0) {
      return base("NEEDS_DATA", [`${pump.tag} has no downstream equipment on record.`], [
        `Add the equipment downstream of ${pump.tag}, its design pressure and relief basis, then re-run.`,
      ]);
    }

    for (const tag of downstream) {
      const eq = plant.find((e) => e.tag === tag);
      const design = eq?.design["designPressure"];
      if (!eq || !design) {
        items.push({ status: "NEEDS_DATA", line: `${tag}: no design pressure on record.`, note: `Add the design pressure of ${tag}.` });
        continue;
      }
      inputs[`${tag}.designPressure`] = design;
      const pd = toQ(design);
      if (!atOrAbove(pMax, pd)) {
        items.push({
          status: "PASS",
          line: `${tag}: p_max ${fmt(pMax, "barg")}${est} < design ${fmt(pd, "barg")} → blocked outlet is not credible, protection by design holds.`,
        });
        continue;
      }
      const head = `${tag}: p_max ${fmt(pMax, "barg")}${est} ≥ design ${fmt(pd, "barg")} → blocked outlet from ${pump.tag} is now a credible scenario.`;
      const basis = eq.reliefBasis;
      if (!basis || !basis.psvTag) {
        textInputs[`${tag}.reliefBasis`] = { value: "no relief device on record" };
        items.push({
          status: "BLOCK",
          line: `${head} ${tag} has no relief device on record.`,
          note: `${tag}: credible overpressure with no relief device. Relief review required.`,
        });
        continue;
      }
      const psv = plant.find((e) => e.tag === basis.psvTag);
      const setP = psv?.design["setPressure"];
      if (!psv || !setP) {
        items.push({
          status: "NEEDS_DATA",
          line: `${head} ${basis.psvTag}: ${psv ? "no set pressure on record" : "not in the plant model"}.`,
          note: `Add ${basis.psvTag} and its set pressure.`,
        });
        continue;
      }
      inputs[`${psv.tag}.setPressure`] = setP;
      if (above(toQ(setP), pd)) {
        items.push({
          status: "BLOCK",
          line: `${head} ${psv.tag} set ${fmt(toQ(setP), "barg")} > design ${fmt(pd, "barg")} → set pressure must not exceed design pressure.`,
          limitHit: {
            name: `${tag} design pressure (${psv.tag} set pressure)`,
            limit: { value: to(pd, "barg"), unit: "barg" },
            value: { value: to(toQ(setP), "barg"), unit: "barg" },
          },
        });
        continue;
      }
      // The scenarios the relief device was sized for, as recorded: listed as
      // an input, not echoed in the line.
      textInputs[`${tag}.reliefBasis.scenariosCovered`] = {
        value: basis.scenariosCovered.length > 0 ? basis.scenariosCovered.join("; ") : "none on record",
        ref: `relief basis of ${psv.tag}`,
      };
      if (!coversBlockedOutlet(basis.scenariosCovered, pump.tag)) {
        const n = basis.scenariosCovered.length;
        items.push({
          status: "BLOCK",
          line: `${head} ${psv.tag} relief basis (${n} scenario${n === 1 ? "" : "s"} on record) does not list "blocked outlet: ${pump.tag}" → relief basis invalidated.`,
          note: `${psv.tag} was never checked for blocked outlet from ${pump.tag}. Relief review required before this change.`,
        });
        continue;
      }
      const cap = psv.design["ratedCapacity"];
      const flow = flowInput(change, pump);
      if (!cap || !flow.m) {
        const missing = [!cap ? `${psv.tag}.ratedCapacity` : "", !flow.m ? `${pump.tag} flow at relieving pressure` : ""].filter(Boolean);
        items.push({
          status: "NEEDS_DATA",
          line: `${head} Scenario covered by ${psv.tag}; missing ${missing.join(" and ")}.`,
          note: `Add ${missing.join(" and ")} (PSV datasheet, vendor curve) to compare capacity.`,
        });
        continue;
      }
      inputs[`${psv.tag}.ratedCapacity`] = cap;
      inputs[`${pump.tag}.flowAtRelievingPressure`] = flow.m;
      const qCap = toQ(cap);
      const qFlow = toQ(flow.m);
      if (!sameDim(qCap.dim, DIM.volumeFlow) || !sameDim(qFlow.dim, DIM.volumeFlow)) {
        items.push({ status: "NEEDS_DATA", line: `${head} Capacity and flow must both be volumetric flows (e.g. m3/h).` });
        continue;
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
        items.push({
          status: "BLOCK",
          line: `${head} Q_pump ${fmt(qFlow, "m3/h", 2)} > ${psv.tag} rated ${fmt(qCap, "m3/h", 2)} → relief valve undersized for this scenario.`,
          limitHit: {
            name: `${psv.tag} rated capacity`,
            limit: { value: to(qCap, "m3/h"), unit: "m3/h" },
            value: { value: to(qFlow, "m3/h"), unit: "m3/h" },
          },
          ...(recordNote ? { note: recordNote } : {}),
        });
      } else {
        items.push({
          status: "PASS",
          line: `${head} Scenario covered by ${psv.tag}: Q_pump ${fmt(qFlow, "m3/h", 2)} ≤ rated ${fmt(qCap, "m3/h", 2)} → OK.`,
          ...(recordNote ? { note: recordNote } : {}),
        });
      }
    }

    let worst: ItemResult = items[0]!;
    for (const it of items) if (STATUS_SEVERITY[it.status] > STATUS_SEVERITY[worst.status]) worst = it;
    const notes = items.map((i) => i.note).filter((n): n is string => n !== undefined);
    if (c2.estimate && worst.status !== "PASS") notes.push("p_max is an estimate (see C2). Confirm it with the vendor curve.");
    return base(worst.status, items.map((i) => i.line), notes, worst.limitHit ? { limitHit: worst.limitHit } : {});
  },
};
