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
 * Only fields measured from zero are compared. Gauge pressures (barg) and
 * °C have an offset, so a correct value near zero would look "ten times
 * smaller" than the design value.
 */

const RATIO_FIELDS = new Set(["densityMaxKgM3", "impellerDiameterMm", "speedRpm", "shutoffHeadM"]);

export function magnitudeWarning(key: string, typed: string | undefined, current: string | undefined): string | null {
  if (!RATIO_FIELDS.has(key)) return null;
  const text = (typed ?? "").trim();
  if (text === "") return null;
  const t = Number(text);
  const c = Number.parseFloat(current ?? "");
  if (!Number.isFinite(t) || !Number.isFinite(c) || t <= 0 || c <= 0) return null;
  const ratio = t / c;
  if (ratio > 0.1 && ratio < 10) return null;
  if (key === "densityMaxKgM3" && t < 10) {
    return `Check the unit: ${text} kg/m3 is far below the design value (${current}). Density is in kg/m3; a specific gravity of ${text} is about ${Math.round(t * 1000)} kg/m3.`;
  }
  const side = ratio >= 10 ? "ten times or more above" : "a tenth or less of";
  return `Check the unit: ${text} is ${side} the design value (${current}).`;
}
