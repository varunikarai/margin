/**
 * C6: trapped-liquid thermal expansion.
 *
 * A liquid-full section closed in at both ends and then warmed by ΔT has
 * nowhere to grow, so it is compressed instead. In a rigid container
 *
 *   Δp = (β / κ) · ΔT,   p_final = p_blocked + Δp
 *
 * with β the volumetric expansion coefficient (taken at the hot end) and κ the
 * isothermal compressibility. Rigid wall and β at T_max both over-predict the
 * rise, so this is a conservative screening check: a BLOCK means the section
 * needs thermal relief or a reason it cannot be closed in.
 * Derivation and cases: docs/ENGINEERING-BASIS.md#c6.
 */

import type { Change, Check, CheckResult, Equipment, Measured, ReliefBasis, Status } from "../contracts.ts";
import { EngineInputError } from "../contracts.ts";
import { type Quantity, DIM, UnitError, fmt, q, sameDim, toDelta } from "../units.ts";

export const C6_ID = "C6";
export const C6_VERSION = "C6-1.3.0";
export const C6_FORMULA = "p_final = p_blocked + (β / κ) · (T_max − T_blocked)";

const REL_TOL = 1e-9;
const ATM = 101_325;

const CITATIONS = [
  "docs/ENGINEERING-BASIS.md#c6 (constant-volume liquid: Δp = β ΔT / κ)",
  "API 521: hydraulic (thermal) expansion of blocked-in liquid as a cause of overpressure",
];

export const C6_INPUTS = [
  "canBeBlockedIn",
  "blockedInPressure",
  "blockedInTemperature",
  "maxTemperature",
  "thermalExpansionCoeff",
  "compressibility",
  "bulkModulus",
  "designPressure",
] as const;
/** `reliefBasis` too: a change that takes thermal relief away must not skip C6 (C6-1.3.0). */
const INPUT_SET: ReadonlySet<string> = new Set([...C6_INPUTS, "reliefBasis"]);

function value(change: Change, line: Equipment, key: string): unknown {
  const fromChange = change.newSpec[key];
  if (fromChange !== undefined) return fromChange;
  return (line.design as Record<string, unknown>)[key];
}

function measured(tag: string, key: string, v: unknown, dim: (typeof DIM)[keyof typeof DIM]): Quantity | undefined {
  if (v === undefined || v === null) return undefined;
  const m = v as Measured;
  if (typeof m !== "object" || typeof m.value !== "number" || typeof m.unit !== "string") {
    throw new EngineInputError(`${tag}: ${key} must be a value with a unit`);
  }
  let x: Quantity;
  try {
    x = q(m.value, m.unit);
  } catch (err) {
    if (err instanceof UnitError) throw new EngineInputError(`${tag}: ${key}: ${err.message}`);
    throw err;
  }
  if (!sameDim(x.dim, dim)) throw new EngineInputError(`${tag}: ${key} has the wrong unit (${m.unit})`);
  return x;
}

/**
 * κ in 1/Pa, level by level: what the change sets wins over the record, and
 * compressibility beats bulk modulus only at the same level. A change that
 * sets a bulk modulus replaces the record's compressibility too.
 */
function compressibility(change: Change, line: Equipment, inputs: Record<string, Measured>): number | undefined {
  const tag = line.tag;
  for (const spec of [change.newSpec, line.design as Record<string, unknown>]) {
    const k = spec.compressibility;
    if (k !== undefined && k !== null) {
      const x = measured(tag, "compressibility", k, DIM.perPascal)!;
      if (x.si <= 0) throw new EngineInputError(`${tag}: compressibility must be positive`);
      inputs[`${tag}.compressibility`] = k as Measured;
      return x.si;
    }
    const b = spec.bulkModulus;
    if (b !== undefined && b !== null) {
      const x = measured(tag, "bulkModulus", b, DIM.pressure)!;
      if (x.si <= 0) throw new EngineInputError(`${tag}: bulk modulus must be positive`);
      inputs[`${tag}.bulkModulus`] = b as Measured;
      return 1 / x.si;
    }
  }
  return undefined;
}

/** The relief basis after the change: the change's own when it sets one, else the record's. */
function reliefBasis(change: Change, line: Equipment): ReliefBasis | undefined {
  const v = change.newSpec["reliefBasis"] as Partial<ReliefBasis> | null | undefined;
  if (v === undefined || v === null) return line.reliefBasis;
  if (typeof v !== "object" || typeof v.psvTag !== "string" || !Array.isArray(v.scenariosCovered) || !v.scenariosCovered.every((s) => typeof s === "string")) {
    throw new EngineInputError(`${line.tag}: reliefBasis must be a relief valve tag and a list of scenarios`);
  }
  return v as ReliefBasis;
}

function coversThermal(b: ReliefBasis | undefined, plant: Equipment[]): b is ReliefBasis {
  if (!b?.psvTag || !plant.some((e) => e.tag === b.psvTag)) return false;
  return b.scenariosCovered.some((s) => s.replace(/\s+/g, "").toLowerCase() === "thermalexpansion");
}

export const C6: Check = {
  id: C6_ID,
  version: C6_VERSION,
  title: "Trapped-liquid thermal expansion",

  appliesTo(change: Change, plant: Equipment[]) {
    const asset = plant.find((e) => e.tag === change.assetTag);
    return (asset?.kind === "line" || asset?.kind === "exchanger") && Object.keys(change.newSpec).some((k) => INPUT_SET.has(k));
  },

  run(change: Change, plant: Equipment[]): CheckResult {
    const line = plant.find((e) => e.tag === change.assetTag)!;
    const tag = line.tag;
    const inputs: Record<string, Measured> = {};
    const outputs: CheckResult["outputs"] = {};
    const done = (status: Status, arithmetic: string[], notes: string[] = []): CheckResult => ({
      checkId: C6_ID,
      status,
      inputs,
      outputs,
      formula: C6_FORMULA,
      formulaVersion: C6_VERSION,
      arithmetic,
      estimate: false,
      citations: CITATIONS,
      notes,
    });

    const blockable = value(change, line, "canBeBlockedIn");
    if (blockable === false) return done("PASS", [`${tag}: cannot be closed in while liquid-full → nothing to trap.`]);
    if (blockable !== true) {
      return done("NEEDS_DATA", [`${tag}: not recorded whether the section can be closed in at both ends.`], [
        `Record ${tag}.canBeBlockedIn (true or false) and re-run.`,
      ]);
    }

    const get = (key: string, dim: (typeof DIM)[keyof typeof DIM]) => {
      const v = value(change, line, key);
      const x = measured(tag, key, v, dim);
      if (x) inputs[`${tag}.${key}`] = v as Measured;
      return x;
    };
    const p0 = get("blockedInPressure", DIM.pressure);
    const t0 = get("blockedInTemperature", DIM.temperature);
    const t1 = get("maxTemperature", DIM.temperature);
    const beta = get("thermalExpansionCoeff", DIM.perKelvin);
    const kappa = compressibility(change, line, inputs);
    const design = get("designPressure", DIM.pressure);

    // Physically impossible values are typos, never plant data; a temperature below
    // absolute zero would turn a warming into a cooling and pass the line.
    for (const [name, x] of [["blocked-in pressure", p0], ["design pressure", design]] as const) {
      if (x && x.si < 0) throw new EngineInputError(`${tag}: ${name} is below absolute zero pressure`);
    }
    for (const [name, x] of [["blocked-in temperature", t0], ["maximum temperature", t1]] as const) {
      if (x && x.si <= 0) throw new EngineInputError(`${tag}: ${name} is at or below absolute zero`);
    }
    if (beta && beta.si <= 0) throw new EngineInputError(`${tag}: thermal expansion coefficient must be positive (C6 does not model water at or below 4 °C)`);

    const relief = reliefBasis(change, line);
    if (coversThermal(relief, plant)) {
      const extra =
        p0 && t0 && t1 && beta && kappa && t1.si > t0.si ? [`${tag}: Δp = β/κ · ΔT = ${((beta.si / kappa) * (t1.si - t0.si) / 1e5).toFixed(2)} bar if closed in without relief.`] : [];
      return done("PASS", [...extra, `${tag}: relief basis lists thermal expansion (${relief.psvTag}) → thermal relief carries the case.`], [
        `${relief.psvTag} carries the trapped-liquid case; C6 does not size it.`,
      ]);
    }

    const missing = [
      !p0 && "blocked-in pressure",
      !t0 && "blocked-in temperature",
      !t1 && "maximum temperature",
      !beta && "thermal expansion coefficient",
      kappa === undefined && "compressibility or bulk modulus",
      !design && "design pressure",
    ].filter((x): x is string => Boolean(x));
    if (missing.length) {
      return done("NEEDS_DATA", [`${tag}: can be closed in, but ${missing.join(", ")} not on record.`], [`Add ${missing.join(", ")} for ${tag} and re-run.`]);
    }

    // No warming means no rise, not a pass: a section closed in at or above
    // its design pressure (say after the design pressure is derated) is still
    // compared, with Δp = 0 and p_final = p_blocked (C6-1.1.0).
    const dT = t1!.si - t0!.si;
    const warms = dT > 0;
    const rate = beta!.si / kappa!; // Pa per K
    const dp = warms ? rate * dT : 0;
    const pFinal = p0!.si + dp;
    outputs["pressureRise"] = { value: dp / 1e5, unit: "bar" };
    outputs["finalPressure"] = { value: (pFinal - ATM) / 1e5, unit: "barg" };
    const arithmetic = warms
      ? [
          `${tag}: β/κ = ${beta!.si.toExponential(3)} K⁻¹ / ${kappa!.toExponential(3)} Pa⁻¹ = ${(rate / 1e5).toFixed(3)} bar/K`,
          `ΔT = ${fmt(t1!, "degC", 1)} − ${fmt(t0!, "degC", 1)} = ${toDelta({ si: dT, dim: DIM.temperature }, "K").toFixed(2)} K → Δp = ${(dp / 1e5).toFixed(3)} bar`,
          `p_final = ${fmt(p0!, "barg", 3)} + ${(dp / 1e5).toFixed(3)} bar = ${((pFinal - ATM) / 1e5).toFixed(3)} barg`,
        ]
      : [
          `${tag}: maximum temperature ${fmt(t1!, "degC", 1)} ≤ blocked-in ${fmt(t0!, "degC", 1)} → the liquid does not warm after closing in: Δp = 0, p_final = p_blocked = ${((pFinal - ATM) / 1e5).toFixed(3)} barg`,
        ];
    const limitG = design!.si - ATM;
    if (pFinal - ATM >= limitG * (1 - REL_TOL)) {
      arithmetic.push(
        warms
          ? `${((pFinal - ATM) / 1e5).toFixed(3)} barg ≥ design ${fmt(design!, "barg", 3)} → trapped liquid can exceed design pressure with no thermal relief.`
          : `${((pFinal - ATM) / 1e5).toFixed(3)} barg ≥ design ${fmt(design!, "barg", 3)} → the section is closed in at or above its design pressure, before any warming.`,
      );
      return {
        ...done(
          "BLOCK",
          arithmetic,
          warms
            ? [
                `Add thermal relief to ${tag} (and list "thermal expansion" in its relief basis), or show it cannot be closed in while liquid-full.`,
                "Screening estimate: rigid pipe and β at the hot end over-predict the rise.",
              ]
            : [
                `${tag} would be closed in at or above its design pressure: keep the design pressure above the blocked-in pressure, lower the blocked-in pressure, or add relief.`,
                "No warming is assumed here, so this does not depend on β or κ.",
              ],
        ),
        limitHit: {
          name: `${tag} design pressure`,
          limit: { value: limitG / 1e5, unit: "barg" },
          value: { value: (pFinal - ATM) / 1e5, unit: "barg" },
        },
      };
    }
    arithmetic.push(`${((pFinal - ATM) / 1e5).toFixed(3)} barg < design ${fmt(design!, "barg", 3)} → within design pressure.`);
    return done("PASS", arithmetic);
  },
};
