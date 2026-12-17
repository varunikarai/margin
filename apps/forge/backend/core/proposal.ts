/**
 * A proposed change as a person enters it (panel form, Rovo action, MCP tool),
 * turned into the change JSON stored in `margin.change`. Pure: no Forge APIs.
 *
 * Only the fields given are set; a blank field means "unchanged". Every result
 * goes through parseChange before it is stored or checked, so malformed input
 * is refused with a message instead of being guessed at.
 */

import { type Equipment, type Measured, units } from "@margin/engine";
import { ChangeDataError } from "./change.ts";
import { unitSuspects } from "./registerCsv.ts";

export interface ProposalInput {
  assetTag?: string;
  changeType?: string;
  expiry?: string;
  description?: string;
  impellerDiameterMm?: number | string;
  speedRpm?: number | string;
  shutoffHeadM?: number | string;
  suctionPressureMaxBarg?: number | string;
  densityMaxKgM3?: number | string;
  flowAtRelievingPressureM3h?: number | string;
  operatingPressureMaxBarg?: number | string;
  alarmHighBarg?: number | string;
  tripHighHighBarg?: number | string;
  setPressureBarg?: number | string;
  designPressureBarg?: number | string;
  /** "yes" or "no" (or true / false): can the line section now be closed in while liquid-full? */
  canBeBlockedIn?: boolean | string;
  blockedInPressureBarg?: number | string;
  maxTemperatureC?: number | string;
}

const PUMP = ["pump"] as const;
const PROTECTED = ["vessel", "exchanger", "line"] as const;
/** C6 runs on a line section and, since C6-1.3.0, an exchanger shell. */
const CLOSABLE = ["line", "exchanger"] as const;

/**
 * Form field → engine field, unit, the source a value typed here has, and the
 * equipment kinds it belongs to (the form shows only those for the chosen item).
 */
export const PROPOSAL_FIELDS = [
  { key: "impellerDiameterMm", field: "impellerDiameter", unit: "mm", source: "USER", label: "Impeller diameter (mm)", kinds: PUMP },
  { key: "speedRpm", field: "speed", unit: "rpm", source: "USER", label: "Speed (rpm)", kinds: PUMP },
  { key: "shutoffHeadM", field: "shutoffHead", unit: "m", source: "VENDOR", label: "Vendor shutoff head (m)", kinds: PUMP },
  { key: "suctionPressureMaxBarg", field: "suctionPressureMax", unit: "barg", source: "USER", label: "Max suction pressure (barg)", kinds: PUMP },
  { key: "densityMaxKgM3", field: "densityMax", unit: "kg/m3", source: "USER", label: "Max density (kg/m3)", kinds: PUMP },
  { key: "flowAtRelievingPressureM3h", field: "flowAtRelievingPressure", unit: "m3/h", source: "VENDOR", label: "Vendor flow at relieving pressure, with this change in (m3/h)", kinds: PUMP },
  { key: "operatingPressureMaxBarg", field: "operatingPressureMax", unit: "barg", source: "USER", label: "Max operating pressure (barg)", kinds: PROTECTED },
  { key: "alarmHighBarg", field: "alarmHigh", unit: "barg", source: "USER", label: "High-pressure alarm, PAH (barg)", kinds: PROTECTED },
  { key: "tripHighHighBarg", field: "tripHighHigh", unit: "barg", source: "USER", label: "High-high trip, PAHH (barg)", kinds: PROTECTED },
  { key: "designPressureBarg", field: "designPressure", unit: "barg", source: "USER", label: "Design pressure (barg)", kinds: PROTECTED },
  { key: "setPressureBarg", field: "setPressure", unit: "barg", source: "USER", label: "Relief valve set pressure (barg)", kinds: ["psv"] as const },
  { key: "blockedInPressureBarg", field: "blockedInPressure", unit: "barg", source: "USER", label: "Pressure when closed in (barg)", kinds: CLOSABLE },
  { key: "maxTemperatureC", field: "maxTemperature", unit: "degC", source: "USER", label: "Highest liquid temperature (°C)", kinds: CLOSABLE },
] as const;

/** The one yes/no field (C6): whether a line section or exchanger shell can now be closed in at both ends while liquid-full. */
export const BLOCKABLE_FIELD = { key: "canBeBlockedIn", field: "canBeBlockedIn", label: "Can be closed in at both ends", kinds: CLOSABLE } as const;

/**
 * Fields given in a proposal that do not belong to this kind of equipment
 * (an impeller on a line, a closed-in answer on a pump), by their form label.
 * The form clears these when the equipment changes; anything still sent is
 * refused rather than stored on the wrong item.
 */
export function fieldsNotFor(input: ProposalInput, kind: string): string[] {
  const wrong: string[] = [];
  for (const f of PROPOSAL_FIELDS) {
    if (!blank(input[f.key]) && !(f.kinds as readonly string[]).includes(kind)) wrong.push(f.label);
  }
  if (!blank(input.canBeBlockedIn) && !(BLOCKABLE_FIELD.kinds as readonly string[]).includes(kind)) wrong.push(BLOCKABLE_FIELD.label);
  return wrong;
}

const INPUT_NAMES: readonly string[] = [
  "assetTag", "changeType", "expiry", "description", "issueKey",
  ...PROPOSAL_FIELDS.map((f) => f.key),
  BLOCKABLE_FIELD.key,
];

/**
 * Lower case letters and digits only: set_pressure, "set pressure, barg", "Density Max (kg/m3)" and a
 * full-width Ｉ all reduce to the plain name. Only spaces, _ . - were taken out before, so a name with
 * brackets, a comma or a slash was no near miss and was dropped while the rest was checked.
 */
function squash(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** A field name with its unit suffix and any "max" taken off, lower case: densityMaxKgM3 and densityKgM3 → "density". */
function stem(name: string): string {
  return squash(name)
    .replace(/(mm|rpm|kgm3|m3h|barg|bara|bar|psig|psia|psi|kpag|kpa|mpa|degc|degf|ft|in|c|f|k|m)$/, "")
    .replace(/max|min/g, "");
}

/** Other names for the end date (endDate, expiryDate, expires, "approved until"), squashed. Whole names only, so a platform key such as expiresAt is left alone. */
const END_DATE = /^expir(es|y|ation)(date|on)?$|^end(s|son|date)$|until$/;

/**
 * Inputs whose name is a near miss of a field the tool reads (densityKgM3,
 * shutoffHead, impellerdiametermm, set_pressure, speed_rpm), each with the name it meant. Such a value
 * would otherwise be dropped silently and the check run without it. Names that
 * look like no field (the platform's own keys) are left alone.
 */
export function misnamedInputs(payload: Record<string, unknown>): { given: string; meant: string }[] {
  const out: { given: string; meant: string }[] = [];
  for (const given of Object.keys(payload)) {
    if (given === "context" || INPUT_NAMES.includes(given) || blank(payload[given])) continue;
    const meant = INPUT_NAMES.find(
      (k) => squash(k) === squash(given) || (stem(given).length >= 4 && stem(k) === stem(given)) || (k === "expiry" && END_DATE.test(squash(given))),
    );
    if (meant) out.push({ given, meant });
  }
  return out;
}

/** Words that name a design quantity or its unit; an input named with one is a value meant to be checked. */
const QUANTITY_WORDS = [
  "density", "gravity", "pressure", "head", "temperature", "impeller", "diameter", "shutoff", "speed", "rpm", "flow", "capacity",
  "setpoint", "suction", "alarm", "relief", "barg", "bara", "psig", "psia", "kgm3", "degc", "degf", "blockedin", "closedin",
];
/** Whole names (squashed) too short to look for inside others. */
const QUANTITY_NAMES = new Set(["sg", "trip", "psi", "kpa", "mpa", "temp"]);

/**
 * Inputs that are neither a field the tool reads nor a near miss of one, but whose name says they
 * carry a design value (specificGravity, vendorHead, relief_set): dropped, the rest would be checked
 * without them and the verdict read as covering them. The platform's own keys (context, cloudId)
 * name no quantity and are left alone.
 */
export function unreadQuantityInputs(payload: Record<string, unknown>): string[] {
  const near = new Set(misnamedInputs(payload).map((m) => m.given));
  return Object.keys(payload).filter((given) => {
    if (given === "context" || INPUT_NAMES.includes(given) || near.has(given) || blank(payload[given])) return false;
    const s = squash(given);
    return QUANTITY_NAMES.has(s) || QUANTITY_NAMES.has(stem(given)) || QUANTITY_WORDS.some((w) => s.includes(w));
  });
}

/**
 * Inputs given beside `issueKey`. With a key the check runs on the change
 * recorded on that work item, so a value given with it was dropped and the
 * stored change's verdict returned as if the value had been checked:
 * MOC-4 (P-102, 260 mm, allowed) asked with a 300 mm impeller came back
 * NEEDS_MOC, allowed, though 300 mm exceeds the casing and is refused by tag.
 * Near-miss names count too (they name a field the caller meant to set).
 */
export function inputsBesideKey(payload: Record<string, unknown>): string[] {
  const given = INPUT_NAMES.filter((k) => k !== "issueKey" && !blank(payload[k]));
  return [...given, ...misnamedInputs(payload).map((m) => m.given), ...unreadQuantityInputs(payload)];
}

/** "yes" / "no" / true / false → boolean; blank → undefined; anything else is refused, not guessed. */
function yesNo(x: unknown): boolean | undefined {
  if (blank(x)) return undefined;
  if (x === true || x === false) return x;
  const t = String(x).trim().toLowerCase();
  if (t === "yes" || t === "true") return true;
  if (t === "no" || t === "false") return false;
  throw new ChangeDataError(`${BLOCKABLE_FIELD.label}: answer yes or no, not ${JSON.stringify(x)}`);
}

/** Numbers may arrive as numeric strings (forms, Rovo). Anything else is left for the parser to reject. */
function num(x: unknown): unknown {
  if (typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))) return Number(x);
  return x;
}

function blank(x: unknown): boolean {
  return x === undefined || x === null || (typeof x === "string" && x.trim() === "");
}

export function buildChange(input: ProposalInput): Record<string, unknown> {
  const newSpec: Record<string, unknown> = {};
  for (const f of PROPOSAL_FIELDS) {
    const v = input[f.key];
    if (blank(v)) continue;
    const value = num(v);
    // No pump delivers a negative flow; the engine refuses one only where relief is reached.
    if (f.field === "flowAtRelievingPressure" && typeof value === "number" && value < 0) {
      throw new ChangeDataError(`${f.label}: a pump cannot deliver a negative flow (${value})`);
    }
    newSpec[f.field] = { value, unit: f.unit, source: f.source };
  }
  const blockable = yesNo(input.canBeBlockedIn);
  if (blockable !== undefined) newSpec[BLOCKABLE_FIELD.field] = blockable;
  // An end date with no type was checked as permanent, so C4 never saw it: P-102 at
  // 250 mm "until 2020-01-01" came back NEEDS_MOC, allowed, where temporary is BLOCK
  // (past its end). The panel always sends a type; an agent may not.
  if (blank(input.changeType) && !blank(input.expiry)) {
    throw new ChangeDataError(
      'an end date (expiry) was given with no change type. Give changeType "temporary" to check it as a temporary change with that end date, or leave out the expiry for a permanent change',
    );
  }
  const type = blank(input.changeType) ? "permanent" : input.changeType;
  // Said permanent, the end date would be dropped the same way, and C4 never runs.
  if (type === "permanent" && !blank(input.expiry)) {
    throw new ChangeDataError(
      'an end date (expiry) was given for a permanent change. Give changeType "temporary" to check it against that end date, or leave out the expiry',
    );
  }
  // A permanent change with only a description would be checked against nothing and
  // come back PASS ("within the limits checked"), whatever the description says. A
  // temporary one still has its end date checked (C4), so it may carry text alone.
  if (type === "permanent" && Object.keys(newSpec).length === 0 && !blank(input.description)) {
    throw new ChangeDataError(
      "the change sets no design value; a description is recorded, never checked. Enter the new value in its field",
    );
  }
  // A description is administrative: recorded with the change, never a design value.
  if (!blank(input.description)) newSpec["notes"] = String(input.description).trim();
  const change: Record<string, unknown> = {
    assetTag: typeof input.assetTag === "string" ? input.assetTag.trim() : input.assetTag,
    type,
    newSpec,
  };
  if (!blank(input.expiry)) change["expiry"] = String(input.expiry).trim();
  return change;
}

export interface EquipmentOption {
  tag: string;
  kind: string;
  label: string;
  /** Current design values for the fields the form offers, e.g. "240 mm". */
  current: Record<string, string>;
}

/** The equipment a change can be raised against, with current values to show beside each field. */
/**
 * Values a change sets that are ten times or more away from the record, the
 * same comparison the register import shows before import (absolute SI, so
 * gauge and °C offsets stay quiet). The panel form says "check the unit"
 * beside the field; an agent calling `check_change` gets these lines instead.
 * Shown, never enforced: the verdict is the engine's, unchanged.
 */
export function unitSuspectsForChange(change: Record<string, unknown>, plant: Equipment[]): string[] {
  const item = plant.find((e) => e.tag === change["assetTag"]);
  const newSpec = change["newSpec"];
  if (!item || typeof newSpec !== "object" || newSpec === null) return [];
  const next: Equipment = { ...item, design: { ...item.design } };
  for (const [k, v] of Object.entries(newSpec)) {
    const m = v as Measured;
    if (typeof m === "object" && m !== null && typeof m.value === "number" && typeof m.unit === "string") next.design[k] = m;
  }
  return unitSuspects([item], [next]);
}

const shownUnit = (u: string) => (u === "degC" ? "°C" : u);

/**
 * A highest liquid temperature below the temperature the line is closed in
 * at. C6 reads that as no warming (Δp = 0), so a slip here passes the line:
 * L-101, closed in at 25 °C on record, came back NEEDS_MOC, allowed, with its
 * highest temperature typed as 20 °C, instead of BLOCK at 36.82 barg. The
 * highest temperature includes the closed-in one, so the pair is refused
 * (equal is fine: closed in at its hottest). The register refuses the same
 * pair on import; this covers the panel save and `check_change`, and, through
 * the gate, a stored change that sets either one of the two.
 */
export function temperatureOrderError(change: Record<string, unknown>, plant: Equipment[]): string | null {
  const item = plant.find((e) => e.tag === change["assetTag"]);
  const newSpec = change["newSpec"];
  if (!item || typeof newSpec !== "object" || newSpec === null) return null;
  const spec = newSpec as Record<string, unknown>;
  const asMeasured = (v: unknown) =>
    typeof v === "object" && v !== null && typeof (v as Measured).value === "number" && typeof (v as Measured).unit === "string" ? (v as Measured) : undefined;
  const newMax = asMeasured(spec["maxTemperature"]);
  const inChange = asMeasured(spec["blockedInTemperature"]);
  if (!newMax && !inChange) return null;
  const t1 = newMax ?? asMeasured(item.design["maxTemperature"]);
  const t0 = inChange ?? asMeasured(item.design["blockedInTemperature"]);
  if (!t1 || !t0) return null;
  let k0: number;
  let k1: number;
  try {
    k0 = units.q(t0.value, t0.unit).si;
    k1 = units.q(t1.value, t1.unit).si;
  } catch {
    return null;
  }
  if (!(k1 < k0)) return null;
  const where = inChange ? "in this change" : "on record";
  const fix = !newMax ? ", or give the new highest temperature too" : inChange ? "" : ", or the closed-in temperature in the register";
  return (
    `${item.tag}: highest liquid temperature ${t1.value} ${shownUnit(t1.unit)}${newMax ? "" : " on record"} is below the temperature it is closed in at ` +
    `(${t0.value} ${shownUnit(t0.unit)} ${where}). The highest temperature includes that one, so the check would read no warming. ` +
    `Correct the value${fix}.`
  );
}

/**
 * A recorded value as the form's helper shows it, in the form's unit first:
 * "10 barg", or "9.9974 barg (recorded as 145 psig)" for a register kept in
 * psig. The ten-times unit warning reads the leading number, so it compares
 * like with like; shown in the recorded unit, a correct 1.5 barg against a
 * suction recorded as 21.8 psig read as "a tenth of the design value".
 */
function currentText(m: Measured, formUnit: string): string {
  if (m.unit === formUnit) return `${m.value} ${shownUnit(m.unit)}`;
  try {
    const v = Number(units.to(units.q(m.value, m.unit), formUnit).toPrecision(6));
    return `${v} ${shownUnit(formUnit)} (recorded as ${m.value} ${shownUnit(m.unit)})`;
  } catch {
    return `${m.value} ${shownUnit(m.unit)}`;
  }
}

export function equipmentOptions(plant: Equipment[]): EquipmentOption[] {
  return plant.map((e) => {
    const current: Record<string, string> = {};
    for (const f of PROPOSAL_FIELDS) {
      const m = e.design[f.field];
      if (m) current[f.key] = currentText(m, f.unit);
    }
    const b = e.design[BLOCKABLE_FIELD.field] as unknown;
    if (typeof b === "boolean") current[BLOCKABLE_FIELD.key] = b ? "yes" : "no";
    return { tag: e.tag, kind: e.kind, label: e.name ? `${e.tag} · ${e.name}` : `${e.tag} · ${e.kind}`, current };
  });
}

/**
 * A stored value as the form shows it: in the form's unit (145 psig shows as
 * 9.997 in the barg field), or undefined when it cannot be shown there (an
 * unknown unit, a unit of another kind, not a number).
 */
function inFormUnit(m: unknown, unit: string): string | undefined {
  if (typeof m !== "object" || m === null) return undefined;
  const { value, unit: from } = m as { value?: unknown; unit?: unknown };
  if (typeof value !== "number" || !Number.isFinite(value) || typeof from !== "string") return undefined;
  if (from === unit) return String(value);
  try {
    return String(Number(units.to(units.q(value, from), unit).toPrecision(10)));
  } catch {
    return undefined;
  }
}

/** The inverse of buildChange, to prefill the form from a stored change. */
export function proposalFromChange(raw: unknown): ProposalInput {
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const spec = (r["newSpec"] ?? {}) as Record<string, unknown>;
  const out: ProposalInput = {};
  if (typeof r["assetTag"] === "string") out.assetTag = r["assetTag"];
  if (typeof r["type"] === "string") out.changeType = r["type"];
  if (typeof r["expiry"] === "string") out.expiry = r["expiry"];
  if (typeof spec["notes"] === "string") out.description = spec["notes"];
  for (const f of PROPOSAL_FIELDS) {
    const shown = inFormUnit(spec[f.field], f.unit);
    if (shown !== undefined) (out as Record<string, unknown>)[f.key] = shown;
  }
  const b = spec[BLOCKABLE_FIELD.field];
  if (typeof b === "boolean") out.canBeBlockedIn = b ? "yes" : "no";
  return out;
}

/**
 * A change saved from the form, laid over the change already stored on the
 * work item. The form shows each value in its own unit and gives every typed
 * value its own source, and it has no field for some values a change can hold
 * (a flow at relieving pressure, a rated capacity, a supplier). Rebuilt from
 * the form alone, a re-save would turn 145 psig into 145 barg, an ESTIMATE
 * head into a VENDOR one, or drop the flow, and a refused change could come
 * back allowed. So, for the same equipment:
 * - a field the person left as shown keeps the stored value (unit, source, reference);
 * - a value the form cannot show is kept as stored;
 * - a field the person changed or cleared follows the form.
 * The stored `oldSpec` is never carried: C1 reads the plant record instead.
 */
export function overStored(built: Record<string, unknown>, stored: unknown): Record<string, unknown> {
  if (typeof stored !== "object" || stored === null) return built;
  const s = stored as Record<string, unknown>;
  const storedTag = typeof s["assetTag"] === "string" ? s["assetTag"].trim() : undefined;
  const storedSpec = s["newSpec"];
  if (storedTag !== built["assetTag"] || typeof storedSpec !== "object" || storedSpec === null) return built;
  const old = storedSpec as Record<string, unknown>;
  const shown = proposalFromChange(stored) as Record<string, unknown>;
  const newSpec = { ...(built["newSpec"] as Record<string, unknown>) };
  const formFields = new Set<string>([...PROPOSAL_FIELDS.map((f) => f.field), BLOCKABLE_FIELD.field, "notes"]);
  for (const f of PROPOSAL_FIELDS) {
    if (!(f.field in old)) continue;
    const typed = newSpec[f.field] as { value?: unknown } | undefined;
    if (shown[f.key] === undefined) {
      // Stored in a form the field cannot show: keep it unless something was typed over it.
      if (typed === undefined) newSpec[f.field] = old[f.field];
    } else if (typed !== undefined && typed.value === Number(shown[f.key])) {
      newSpec[f.field] = old[f.field];
    }
  }
  for (const [k, v] of Object.entries(old)) {
    if (!formFields.has(k) && !(k in newSpec)) newSpec[k] = v;
  }
  return { ...built, newSpec };
}
