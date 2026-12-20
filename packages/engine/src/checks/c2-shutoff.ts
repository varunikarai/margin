/**
 * C2: centrifugal pump shutoff (deadhead) pressure against downstream design pressure.
 *
 *   p_max = p_s,max + rho_max * g * H0
 *
 * H0 is the shutoff head of the impeller actually fitted. If the vendor curve
 * for the new impeller gives H0, that value is used. Otherwise H0 is estimated
 * from the reference impeller with the affinity law at shutoff,
 *
 *   H0_new = H0_ref * (D_new / D_ref)^2 * (N_new / N_ref)^2
 *
 * and every result that depends on it is flagged as an estimate.
 *
 * A vendor H0 is cross-checked against that same estimate. If the two differ
 * by more than VENDOR_HEAD_TOLERANCE, the vendor value is treated as unconfirmed
 * (a typo or the wrong curve) and the check cannot pass.
 *
 * A firm p_max that the change leaves below the limit but within the estimate
 * band goes to MOC review (C2-1.4.0): the review confirms the shutoff head. A
 * change that leaves the pump as it is on record is not held to that.
 *
 * Beside the verdict, C2 reports P(exceed): the chance that the true shutoff
 * pressure reaches the tightest downstream design pressure if the true H0 lies
 * anywhere within SHUTOFF_HEAD_TOLERANCE of the H0 used, all values equally
 * likely. It is display only: the verdict never reads it.
 * Derivation and limits: docs/ENGINEERING-BASIS.md#c2.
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
import { above, atOrAbove, blockedOutletRelief, toQ } from "./relief.ts";
import {
  type Dim,
  type Quantity,
  ATM_PA,
  DIM,
  add,
  compare,
  fmt,
  fmtDelta,
  mul,
  q,
  ratio,
  sameDim,
  scale,
  to,
} from "../units.ts";

export const C2_ID = "C2";
export const C2_VERSION = "C2-1.4.1";
/**
 * Largest relative difference allowed between a vendor shutoff head and the
 * affinity-law estimate from the reference impeller before C2 asks for the
 * curve to be confirmed. See docs/ENGINEERING-BASIS.md#c2.
 */
export const VENDOR_HEAD_TOLERANCE = 0.25;

/**
 * Half-width of the error model behind P(exceed): the true shutoff head is
 * taken as uniform within +/-10% of the H0 used. 10% is the upper end of the
 * API 610 shop-test tolerance on shutoff head as reported by Webber, Blaikie
 * and Winslow (2018). See docs/ENGINEERING-BASIS.md#c2-exceed.
 */
export const SHUTOFF_HEAD_TOLERANCE = 0.1;

/**
 * P(exceed) under the C2 error model: the chance that p_s + rho*g*H0*(1 + e)
 * reaches the limit when e is uniform on [-tol, +tol]. Worst-case suction and
 * density are already worst cases, so only H0 carries the error.
 *
 *   e* = (limit - p_max) / (rho*g*H0),   P = clamp((tol - e*) / (2*tol), 0, 1)
 *
 * Display only. With no pump rise (H0 = 0) the answer is 1 at or above the
 * limit and 0 below it.
 */
export function exceedProbability(
  pMax: Quantity,
  rise: Quantity,
  limit: Quantity,
  tol: number = SHUTOFF_HEAD_TOLERANCE,
): number {
  compare(pMax, limit); // dimension guard
  if (!(tol > 0)) throw new EngineInputError("shutoff head tolerance must be positive");
  const margin = limit.si - pMax.si;
  if (rise.si <= 0) return margin <= 0 ? 1 : 0;
  const eStar = margin / rise.si;
  return Math.min(1, Math.max(0, (tol - eStar) / (2 * tol)));
}

export const C2_FORMULA =
  "p_max = p_s,max + rho_max * g * H0;  H0_new = H0_ref * (D_new/D_ref)^2 * (N_new/N_ref)^2 when no vendor value";

/** The pump values p_max is computed from. */
const PUMP_FIELDS = ["impellerDiameter", "speed", "shutoffHead", "suctionPressureMax", "densityMax"] as const;

/** True when every pump value the change sets is the one on record, so p_max is what it was. */
function pumpUnchanged(change: Change, pump: Equipment): boolean {
  return PUMP_FIELDS.filter((k) => k in change.newSpec).every((k) => {
    const recorded = pump.design[k];
    if (!recorded) return false;
    const was = toQ(recorded).si;
    return Math.abs(toQ(change.newSpec[k] as Measured).si - was) <= 1e-9 * Math.abs(was);
  });
}

export interface ShutoffInputs {
  suctionMax: Quantity;
  density: Quantity;
  g: Quantity;
  shutoffHead: Quantity;
}

/** Absolute discharge pressure at shutoff. */
export function shutoffDischarge(i: ShutoffInputs): Quantity {
  if (!sameDim(i.suctionMax.dim, DIM.pressure)) throw new EngineInputError("suction must be a pressure");
  // A gauge suction below about -1.013 barg is below absolute zero: a typo, never a plant value, and it would lower p_max.
  if (i.suctionMax.si < 0) throw new EngineInputError("maximum suction pressure is below absolute zero pressure");
  if (i.density.si <= 0) throw new EngineInputError("density must be positive");
  if (i.g.si <= 0) throw new EngineInputError("g must be positive");
  if (i.shutoffHead.si < 0) throw new EngineInputError("shutoff head cannot be negative");
  return add(i.suctionMax, mul(mul(i.density, i.g), i.shutoffHead));
}

/** Affinity-law estimate of shutoff head for a new diameter and speed. */
export function estimateShutoffHead(
  h0Ref: Quantity,
  dRef: Quantity,
  dNew: Quantity,
  nRef?: Quantity,
  nNew?: Quantity,
): Quantity {
  if (dRef.si <= 0 || dNew.si <= 0) throw new EngineInputError("impeller diameter must be positive");
  if (h0Ref.si < 0) throw new EngineInputError("shutoff head cannot be negative");
  let k = ratio(dNew, dRef) ** 2;
  if (nRef && nNew) {
    if (nRef.si <= 0 || nNew.si <= 0) throw new EngineInputError("speed must be positive");
    k *= ratio(nNew, nRef) ** 2;
  }
  return scale(h0Ref, k);
}

function isMeasured(x: unknown): x is Measured {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as Measured).value === "number" &&
    typeof (x as Measured).unit === "string"
  );
}

function measured(x: unknown, fallbackSource: Measured["source"] = "USER"): Measured | undefined {
  if (!isMeasured(x)) return undefined;
  return { ...x, source: (x as Partial<Measured>).source ?? fallbackSource };
}

/**
 * E3: p_max could not be computed (pump data missing), so nothing was
 * estimated: estimate is false and there are no outputs.
 */
function needsData(change: Change, missing: string[], inputs: Record<string, Measured>): CheckResult {
  return {
    checkId: C2_ID,
    status: "NEEDS_DATA",
    inputs,
    outputs: {},
    formula: C2_FORMULA,
    formulaVersion: C2_VERSION,
    arithmetic: [`Cannot evaluate ${change.assetTag}: missing ${missing.join(", ")}.`],
    estimate: false,
    citations: [],
    notes: ["Add the missing design data (datasheet or vendor curve) and re-run."],
  };
}

export const C2: Check = {
  id: C2_ID,
  version: C2_VERSION,
  title: "Pump shutoff pressure vs downstream design pressure",

  appliesTo(change, plant) {
    const pump = plant.find((e) => e.tag === change.assetTag);
    if (!pump || pump.kind !== "pump") return false;
    const n = change.newSpec;
    return (
      "impellerDiameter" in n || "speed" in n || "shutoffHead" in n || "suctionPressureMax" in n || "densityMax" in n
    );
  },

  run(change: Change, plant: Equipment[], config: EngineConfig): CheckResult {
    const pump = plant.find((e) => e.tag === change.assetTag);
    if (!pump) throw new EngineInputError(`Unknown equipment ${change.assetTag}`);
    const band = config.estimateBand;
    if (!Number.isFinite(band) || band <= 0 || band >= 1) {
      throw new EngineInputError(`estimateBand must be a fraction above 0 and below 1, got ${band}`);
    }

    const d = pump.design;
    const inputs: Record<string, Measured> = {};
    const missing: string[] = [];
    const need = (key: string): Measured | undefined => {
      const m = d[key];
      if (m) inputs[key] = m;
      else missing.push(`${pump.tag}.${key}`);
      return m;
    };

    // A field the change sets must be a finite number with a known unit of the
    // right kind. A malformed value is rejected, never replaced by the old one.
    const spec = (key: string, dim: Dim, fallbackSource: Measured["source"] = "USER"): Measured | undefined => {
      if (!(key in change.newSpec)) return undefined;
      const raw = change.newSpec[key];
      const m = measured(raw, fallbackSource);
      if (!m) throw new EngineInputError(`${pump.tag}: new ${key} must be a number with a unit, got ${JSON.stringify(raw)}`);
      let value: Quantity;
      try {
        value = toQ(m);
      } catch (e) {
        throw new EngineInputError(`${pump.tag}: new ${key}: ${(e as Error).message}`);
      }
      if (!sameDim(value.dim, dim)) throw new EngineInputError(`${pump.tag}: new ${key} has the wrong kind of unit (${m.unit})`);
      return m;
    };
    const suctionNew = spec("suctionPressureMax", DIM.pressure);
    const densityNew = spec("densityMax", DIM.density);
    const dNewSpec = spec("impellerDiameter", DIM.length);
    const nNewSpec = spec("speed", DIM.frequency);
    const vendorH0 = spec("shutoffHead", DIM.length, "VENDOR");

    const suction = suctionNew ?? need("suctionPressureMax");
    if (suctionNew) inputs["suctionPressureMax"] = suctionNew;
    const density = densityNew ?? need("densityMax");
    if (densityNew) inputs["densityMax"] = densityNew;
    const h0Ref = need("shutoffHead");
    const dRef = need("impellerDiameter");
    const nRef = d["speed"];
    // A new speed can only be scaled from a reference speed. Without a vendor
    // head for the new conditions, that reference is required.
    if (nNewSpec && !nRef && !vendorH0) missing.push(`${pump.tag}.speed (reference for the new ${nNewSpec.value} ${nNewSpec.unit})`);
    if (!suction || !density || !h0Ref || !dRef || missing.length > 0) return needsData(change, missing, inputs);

    // Refused here, not only where the affinity law reads them: with a vendor
    // head and no reference speed nothing scales, and a speed of 0 rpm passed.
    for (const [name, v] of [
      ["impellerDiameter on record", dRef],
      ["speed on record", nRef],
      ["new impellerDiameter", dNewSpec],
      ["new speed", nNewSpec],
    ] as const) {
      if (v && toQ(v).si <= 0) throw new EngineInputError(`${pump.tag}: ${name} must be positive, got ${v.value} ${v.unit}`);
    }

    const dNew = dNewSpec ?? dRef;
    const nNew = nNewSpec ?? nRef;
    inputs["impellerDiameter.new"] = dNew;
    if (nRef) inputs["speed"] = nRef;
    if (nNew && nNew !== nRef) inputs["speed.new"] = nNew;
    inputs["g"] = config.g;

    const casingMax = d["impellerDiameterMaxForCasing"];
    if (casingMax && above(toQ(dNew), toQ(casingMax))) {
      throw new EngineInputError(
        `${pump.tag}: new impeller ${dNew.value} ${dNew.unit} exceeds casing maximum ${casingMax.value} ${casingMax.unit}`,
      );
    }

    const arithmetic: string[] = [];
    let h0: Quantity;
    let estimate: boolean;
    let affinity = false;
    let vendorDoubt: { pct: string; hAff: Quantity } | undefined;
    const sameImpeller = toQ(dNew).si === toQ(dRef).si && (!nRef || !nNew || toQ(nNew).si === toQ(nRef).si);

    if (vendorH0) {
      h0 = toQ(vendorH0);
      inputs["shutoffHead.new"] = vendorH0;
      estimate = vendorH0.source === "ESTIMATE";
      arithmetic.push(`H0 = ${fmt(h0, "m", 3)} (vendor curve for ${dNew.value} ${dNew.unit})`);
      // Cross-check the vendor value against the affinity law. Skipped only
      // when a new speed has no reference speed to scale from.
      if (!(nNewSpec && !nRef)) {
        const useSpeed = nRef && nNew ? ([toQ(nRef), toQ(nNew)] as const) : undefined;
        const hAff = estimateShutoffHead(toQ(h0Ref), toQ(dRef), toQ(dNew), useSpeed?.[0], useSpeed?.[1]);
        const diff = hAff.si > 0 ? Math.abs(h0.si - hAff.si) / hAff.si : h0.si === 0 ? 0 : Infinity;
        const pct = Number.isFinite(diff) ? `${(diff * 100).toFixed(0)}%` : "an unbounded amount";
        const check = `vendor H0 ${fmt(h0, "m", 3)} vs affinity estimate ${fmt(hAff, "m", 3)} (from ${fmt(toQ(h0Ref), "m", 3)} at ${dRef.value} ${dRef.unit})`;
        if (diff > VENDOR_HEAD_TOLERANCE) {
          vendorDoubt = { pct, hAff };
          arithmetic.push(`${check}: differs by ${pct} > ${VENDOR_HEAD_TOLERANCE * 100}% → vendor value unconfirmed`);
        } else {
          arithmetic.push(`${check}: within ${VENDOR_HEAD_TOLERANCE * 100}% → consistent`);
        }
      }
    } else if (sameImpeller) {
      h0 = toQ(h0Ref);
      estimate = h0Ref.source === "ESTIMATE";
      arithmetic.push(`H0 = ${fmt(h0, "m", 3)} (${h0Ref.source.toLowerCase()} value for ${dRef.value} ${dRef.unit})`);
    } else {
      const useSpeed = nRef && nNew ? ([toQ(nRef), toQ(nNew)] as const) : undefined;
      h0 = estimateShutoffHead(toQ(h0Ref), toQ(dRef), toQ(dNew), useSpeed?.[0], useSpeed?.[1]);
      estimate = true;
      affinity = true;
      const speedPart =
        useSpeed && toQ(nNew!).si !== toQ(nRef!).si
          ? ` × (${nNew!.value} ${nNew!.unit} / ${nRef!.value} ${nRef!.unit})^2`
          : "";
      arithmetic.push(
        `H0 = ${fmt(toQ(h0Ref), "m", 3)} × (${dNew.value} ${dNew.unit} / ${dRef.value} ${dRef.unit})^2${speedPart} = ${fmt(h0, "m", 3)}` +
          "  [ESTIMATE: affinity law at shutoff, confirm with the vendor curve]",
      );
    }

    const rho = toQ(density);
    const g = toQ(config.g);
    const rise = mul(mul(rho, g), h0);
    const pMax = shutoffDischarge({ suctionMax: toQ(suction), density: rho, g, shutoffHead: h0 });

    arithmetic.push(
      `rho·g·H0 = ${density.value} kg/m3 × ${to(g, "m/s2")} m/s2 × ${fmt(h0, "m", 3)} = ${fmtDelta(rise, "bar")}`,
      `p_max = ${fmt(toQ(suction), "barg")} + ${fmtDelta(rise, "bar")} = ${fmt(pMax, "barg")}`,
    );

    // Split downstream items into those with a design pressure on record and
    // those without one (including tags that are not in the plant model).
    // An item without a limit is never skipped: missing data is NEEDS_DATA.
    const downstream: Equipment[] = [];
    const noLimit: string[] = [];
    for (const tag of pump.downstream ?? []) {
      const eq = plant.find((e) => e.tag === tag);
      if (eq && eq.design["designPressure"]) downstream.push(eq);
      else noLimit.push(eq ? tag : `${tag} (not in the plant model)`);
    }

    // E2: the result is an estimate if H0 comes from the affinity law or if any
    // input the verdict rests on is marked ESTIMATE: worst-case suction, density,
    // the H0 actually used (and the diameters and speeds when it is scaled), and
    // the downstream design pressures it is compared with.
    const used: [string, Measured][] = [
      ["suctionPressureMax", suction],
      ["densityMax", density],
    ];
    if (vendorH0) used.push(["shutoffHead.new", vendorH0]);
    else {
      used.push(["shutoffHead", h0Ref]);
      if (affinity) {
        used.push(["impellerDiameter", dRef], ["impellerDiameter.new", dNew]);
        if (nRef && nNew) used.push(["speed", nRef], ["speed.new", nNew]);
      }
    }
    for (const eq of downstream) used.push([`${eq.tag}.designPressure`, eq.design["designPressure"]!]);
    const estimatedInputs = used.filter(([, m]) => m.source === "ESTIMATE").map(([k]) => k);
    if (estimatedInputs.length > 0) estimate = true;

    const textInputs: Record<string, TextInput> = {};
    const carried: { tag: string; psv: string }[] = [];
    const reliefNotes: string[] = [];
    const close: string[] = [];
    let worst: { status: Status; eq: Equipment; limit: Quantity } | undefined;
    let tightest: { eq: Equipment; limit: Quantity } | undefined;
    for (const eq of downstream) {
      const limitM = eq.design["designPressure"]!;
      inputs[`${eq.tag}.designPressure`] = limitM;
      const limit = toQ(limitM);
      if (!tightest || limit.si < tightest.limit.si) tightest = { eq, limit };
      let status: Status;
      if (atOrAbove(pMax, limit)) {
        // C2-1.3.0: above design is refused unless the relief valve on record
        // carries this exact scenario (C5's rule, in full). Then it is a change
        // for MOC review, not a refusal. Resting on an estimate or an
        // unconfirmed vendor head, it still cannot pass.
        const relief = blockedOutletRelief({ change, plant, pump, eq, designPressure: limit, head: `${eq.tag}:` }, {}, {});
        const line = `${eq.tag} design pressure ${fmt(limit, "barg")}: ${fmt(pMax, "barg")} ≥ limit`;
        if (relief.status === "NEEDS_DATA" && relief.staleFlow) {
          // The valve is listed for this case, but its capacity can only be
          // compared with the pump's flow once the change is in, which the change
          // does not give. Refused until it does (C2-1.3.1, C2-1.3.2).
          status = "NEEDS_DATA";
          arithmetic.push(`${line}; ${eq.reliefBasis!.psvTag} is listed for a blocked outlet from ${pump.tag}, but ${pump.tag}'s flow at relieving pressure with this change in is not given → cannot confirm the relief carries it`);
          if (relief.note) reliefNotes.push(relief.note);
        } else if (relief.status !== "PASS") {
          status = "BLOCK";
          arithmetic.push(`${line} → EXCEEDED`);
        } else {
          const psv = eq.reliefBasis!.psvTag;
          const firm = !estimate && !vendorDoubt;
          status = firm ? "NEEDS_MOC" : "NEEDS_DATA";
          arithmetic.push(
            firm
              ? `${line}, and ${psv} is set and sized for a blocked outlet from ${pump.tag} (C5) → RELIEF CARRIES IT`
              : `${line}, and ${psv} is sized for a blocked outlet from ${pump.tag} (C5), but p_max is not firm → vendor curve required`,
          );
          carried.push({ tag: eq.tag, psv });
          if (firm) textInputs[`${eq.tag}.carriedBy`] = { value: psv, ref: `relief basis of ${psv}, checked by C5's rule` };
          if (relief.note) reliefNotes.push(relief.note);
        }
      } else {
        const limitGauge = limit.si - ATM_PA;
        const threshold = ATM_PA + limitGauge * (1 - config.estimateBand);
        if (estimate && pMax.si >= threshold) {
          status = "NEEDS_DATA";
          arithmetic.push(
            `${eq.tag} design pressure ${fmt(limit, "barg")}: ${fmt(pMax, "barg")} is below the limit but within ${(config.estimateBand * 100).toFixed(0)}% on an estimate → vendor curve required`,
          );
        } else if (pMax.si >= threshold && !pumpUnchanged(change, pump)) {
          // C2-1.4.0: firm, but a shutoff head off by the tolerance behind the
          // band could still reach the limit. A person confirms it.
          status = "NEEDS_MOC";
          close.push(eq.tag);
          arithmetic.push(
            `${eq.tag} design pressure ${fmt(limit, "barg")}: ${fmt(pMax, "barg")} is below the limit but within ${(config.estimateBand * 100).toFixed(0)}% → MOC REVIEW`,
          );
        } else {
          status = "PASS";
          arithmetic.push(`${eq.tag} design pressure ${fmt(limit, "barg")}: ${fmt(pMax, "barg")} < limit → OK`);
        }
      }
      if (!worst || STATUS_SEVERITY[status] > STATUS_SEVERITY[worst.status]) worst = { status, eq, limit };
    }

    // P(exceed), display only: computed after the verdicts above and never read
    // by them. With several downstream items the tightest limit decides, since
    // one H0 error moves p_max against all of them at once.
    let pExceed: number | undefined;
    if (tightest) {
      pExceed = exceedProbability(pMax, rise, tightest.limit);
      const tolPct = (SHUTOFF_HEAD_TOLERANCE * 100).toFixed(0);
      const eStarText =
        rise.si > 0
          ? `e* = (limit - p_max) / (rho·g·H0) = (${to(tightest.limit, "barg").toFixed(4)} - ${to(pMax, "barg").toFixed(4)}) bar / ${fmtDelta(rise, "bar")} = ${((tightest.limit.si - pMax.si) / rise.si).toFixed(4)}; P = (${SHUTOFF_HEAD_TOLERANCE} - e*) / ${2 * SHUTOFF_HEAD_TOLERANCE}, clamped to 0..1`
          : "no pump rise, so P is 1 at or above the limit and 0 below it";
      arithmetic.push(
        `P(exceed ${tightest.eq.tag} design pressure) = ${(pExceed * 100).toFixed(1)}% if the true H0 is anywhere within ±${tolPct}% of ${fmt(h0, "m", 3)} (assumed: the upper end of the 5 to 10% in Webber et al., 2018): ${eStarText}  [display only, verdict unchanged]`,
      );
    }

    // A known limit exceeded still blocks. Otherwise an item with no design
    // pressure on record means the check cannot pass.
    // E1: with no known limit the verdict is NEEDS_DATA, but p_max and its
    // arithmetic are still returned.
    let status: Status = worst ? worst.status : "NEEDS_DATA";
    if (!worst && noLimit.length === 0) {
      arithmetic.push(`${pump.tag} has no downstream equipment on record → nothing to compare ${fmt(pMax, "barg")} with`);
    }
    if (noLimit.length > 0 && status !== "BLOCK") {
      status = "NEEDS_DATA";
      arithmetic.push(
        `${noLimit.join(", ")}: no design pressure on record → cannot confirm ${fmt(pMax, "barg")} stays below it`,
      );
    }

    // A vendor head far from the affinity estimate is unconfirmed: it cannot
    // pass, but a known limit it already exceeds still blocks.
    if (vendorDoubt && status !== "BLOCK") status = "NEEDS_DATA";

    const notes: string[] = [];
    if (vendorDoubt) {
      notes.push(
        `Vendor shutoff head differs from the affinity-law estimate (${fmt(vendorDoubt.hAff, "m", 3)}) by ${vendorDoubt.pct}. Confirm the vendor curve value for ${dNew.value} ${dNew.unit} and re-run.`,
      );
    }
    if (affinity) notes.push("Shutoff head is an affinity-law estimate. Enter the vendor curve value for a firm verdict.");
    if (estimatedInputs.length > 0) {
      notes.push(`Inputs marked ESTIMATE: ${estimatedInputs.join(", ")}. Confirm them for a firm verdict.`);
    }
    if (status === "NEEDS_DATA" && noLimit.length > 0) {
      notes.push(`Add the design pressure of ${noLimit.join(", ")} (datasheet or nameplate) and re-run.`);
    }
    if (!worst && noLimit.length === 0) {
      notes.push(`Add the equipment downstream of ${pump.tag} and its design pressure, then re-run.`);
    }
    if (status === "BLOCK") {
      notes.push(
        `${worst!.eq.tag} can now see more than its design pressure on a blocked outlet. Check its relief basis (C5).`,
      );
    }

    if (status === "NEEDS_MOC" && close.length > 0) {
      notes.push(
        `This change leaves ${fmt(pMax, "barg")} within ${(config.estimateBand * 100).toFixed(0)}% of the design pressure of ${close.join(", ")}. The MOC review must confirm the shutoff head of ${fmt(h0, "m", 3)}, for example with the pump's shop test.`,
      );
    }
    for (const c of carried) {
      notes.push(`${c.tag} relies on ${c.psv}, not on its design pressure, for a blocked outlet from ${pump.tag}. The MOC review must confirm that relief basis.`);
    }
    notes.push(...new Set(reliefNotes));

    return {
      checkId: C2_ID,
      status,
      inputs,
      ...(Object.keys(textInputs).length > 0 ? { textInputs } : {}),
      outputs: {
        shutoffHead: { value: to(h0, "m"), unit: "m" },
        pressureRise: { value: to(rise, "bar"), unit: "bar" },
        shutoffDischargePressure: { value: to(pMax, "barg"), unit: "barg" },
        ...(pExceed !== undefined ? { exceedProbability: { value: pExceed, unit: "1" } } : {}),
      },
      formula: C2_FORMULA,
      formulaVersion: C2_VERSION,
      arithmetic,
      ...(status === "BLOCK"
        ? {
            limitHit: {
              name: `${worst!.eq.tag} design pressure`,
              limit: { value: to(worst!.limit, "barg"), unit: "barg" },
              value: { value: to(pMax, "barg"), unit: "barg" },
            },
          }
        : {}),
      estimate,
      citations: ["Energy balance across the pump at zero flow", "Pump affinity law at constant geometry"],
      notes,
    };
  },
};
