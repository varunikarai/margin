/**
 * A typed value ten times or more away from the design value on record is
 * most likely the wrong unit: a specific gravity of 0.85 typed into the
 * kg/m3 field, an impeller of 0.26 (metres) into the mm field. Such a typo can
 * turn a BLOCK into an allowed change (0.85 kg/m3 brings P-101's 260 mm
 * impeller from 10.80 barg to 1.51 barg against E-101's 10.00), so the form
 * says so beside the field. Pure, no Forge imports, unit tested.
 *
 * It is shown, never enforced: the engine and the gate decide, and a real
 * change of service can move a value this far.
 *
 * Fields measured from zero are compared both ways. Gauge pressures (barg)
 * are compared upward only, against a design value of at least 1 barg: a
 * correct gauge value can sit near zero, but one ten times above the record
 * is most likely psi (E-101's design pressure typed as 145 passes C3 and
 * leaves the change allowed). °C is not compared: an offset scale both ways.
 *
 * Two gauge fields are also compared downward, because a lower value there
 * lowers the pressure a check computes: the worst-case suction (C2) and the
 * pressure when closed in (C6). P-101's suction of 1.5 barg typed as 0.15
 * (MPa) turns its 260 mm BLOCK into an allowed NEEDS_MOC once a vendor head
 * is given.
 *
 * Before any of that, a value the check cannot read as a number ("9,5" with a
 * decimal comma, "260 mm" with its unit) is named while it is typed: saved, it
 * would come back NEEDS_DATA with a parser message.
 */

const RATIO_FIELDS = new Set(["densityMaxKgM3", "impellerDiameterMm", "speedRpm", "shutoffHeadM", "flowAtRelievingPressureM3h"]);
const GAUGE_FIELDS = new Set([
  "suctionPressureMaxBarg",
  "operatingPressureMaxBarg",
  "alarmHighBarg",
  "tripHighHighBarg",
  "designPressureBarg",
  "setPressureBarg",
  "blockedInPressureBarg",
]);
const LOWER_IS_RISKIER = new Set(["suctionPressureMaxBarg", "blockedInPressureBarg"]);
const PSI_PER_BAR = 14.5038;

function gaugeWarning(key: string, text: string, t: number, c: number, current: string): string | null {
  if (c < 1) return null;
  if (t / c >= 10) {
    return `Check the unit: ${text} barg is ten times or more above the design value (${current}). If it is in psi, ${text} psig is about ${(t / PSI_PER_BAR).toFixed(1)} barg.`;
  }
  if (LOWER_IS_RISKIER.has(key) && t / c <= 0.1) {
    return `Check the unit: ${text} barg is a tenth or less of the design value (${current}), and a lower value here lowers the pressure the check computes. If it is in MPa, ${text} MPa is about ${(t * 10).toFixed(1)} barg.`;
  }
  return null;
}

/** Why a typed value is not a number the check reads, or null when it is one (the same test the save applies). */
export function numberWarning(typed: string | undefined): string | null {
  const text = (typed ?? "").trim();
  if (text === "" || Number.isFinite(Number(text))) return null;
  if (/^[+-]?\d+,\d+$/.test(text)) {
    const point = text.replace(",", ".");
    // "2,950" may be a thousands separator; "0,245" never is.
    const either = /^[+-]?[1-9]\d{0,2},\d{3}$/.test(text) ? `${point} or ${text.replace(",", "")}` : point;
    return `Not a number the check can read: write it with a decimal point and no thousands separator (${either}).`;
  }
  const lead = /^([+-]?(\d+\.?\d*|\.\d+))\s*[^\d\s.,+-]/.exec(text);
  if (lead) return `Not a number the check can read: write the number alone (${lead[1]}), in the unit the field names.`;
  return "Not a number the check can read. Saved like this, the check returns NEEDS_DATA.";
}

/** The pump values the check refuses at zero or below (shutoff head and flow only below zero), with the name the check uses. */
const POSITIVE: Record<string, { noun: string; zeroOk: boolean }> = {
  impellerDiameterMm: { noun: "impeller diameter", zeroOk: false },
  speedRpm: { noun: "speed", zeroOk: false },
  densityMaxKgM3: { noun: "density", zeroOk: false },
  shutoffHeadM: { noun: "shutoff head", zeroOk: true },
  flowAtRelievingPressureM3h: { noun: "flow", zeroOk: true },
};

/** A zero or negative value the check refuses (the same rule the engine applies), named while it is typed. */
function signWarning(key: string, text: string, t: number): string | null {
  const rule = POSITIVE[key];
  if (!rule || t > 0 || (rule.zeroOk && t === 0)) return null;
  const why = rule.zeroOk ? "it cannot be negative" : "it must be more than zero";
  return `${text} is not a possible ${rule.noun}: ${why}. Saved like this, the check returns NEEDS_DATA.`;
}

export function magnitudeWarning(key: string, typed: string | undefined, current: string | undefined): string | null {
  const nan = numberWarning(typed);
  if (nan) return nan;
  const typedText = (typed ?? "").trim();
  if (typedText !== "") {
    const sign = signWarning(key, typedText, Number(typedText));
    if (sign) return sign;
  }
  if (!RATIO_FIELDS.has(key) && !GAUGE_FIELDS.has(key)) return null;
  const text = (typed ?? "").trim();
  if (text === "") return null;
  const t = Number(text);
  const c = Number.parseFloat(current ?? "");
  if (!Number.isFinite(t) || !Number.isFinite(c) || t <= 0 || c <= 0) return null;
  if (GAUGE_FIELDS.has(key)) return gaugeWarning(key, text, t, c, current ?? "");
  const ratio = t / c;
  if (ratio > 0.1 && ratio < 10) return null;
  if (key === "densityMaxKgM3" && t < 10) {
    return `Check the unit: ${text} kg/m3 is far below the design value (${current}). Density is in kg/m3; a specific gravity of ${text} is about ${Math.round(t * 1000)} kg/m3.`;
  }
  const side = ratio >= 10 ? "ten times or more above" : "a tenth or less of";
  return `Check the unit: ${text} is ${side} the design value (${current}).`;
}
