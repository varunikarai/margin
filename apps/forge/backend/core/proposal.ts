/**
 * A proposed change as a person enters it (panel form, Rovo action, MCP tool),
 * turned into the change JSON stored in `margin.change`. Pure: no Forge APIs.
 *
 * Only the fields given are set; a blank field means "unchanged". Every result
 * goes through parseChange before it is stored or checked, so malformed input
 * is refused with a message instead of being guessed at.
 */

import type { Equipment, Measured } from "@margin/engine";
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
const LINE = ["line"] as const;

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
  { key: "operatingPressureMaxBarg", field: "operatingPressureMax", unit: "barg", source: "USER", label: "Max operating pressure (barg)", kinds: PROTECTED },
  { key: "alarmHighBarg", field: "alarmHigh", unit: "barg", source: "USER", label: "High-pressure alarm, PAH (barg)", kinds: PROTECTED },
  { key: "tripHighHighBarg", field: "tripHighHigh", unit: "barg", source: "USER", label: "High-high trip, PAHH (barg)", kinds: PROTECTED },
  { key: "designPressureBarg", field: "designPressure", unit: "barg", source: "USER", label: "Design pressure (barg)", kinds: PROTECTED },
  { key: "setPressureBarg", field: "setPressure", unit: "barg", source: "USER", label: "Relief valve set pressure (barg)", kinds: ["psv"] as const },
  { key: "blockedInPressureBarg", field: "blockedInPressure", unit: "barg", source: "USER", label: "Pressure when closed in (barg)", kinds: LINE },
  { key: "maxTemperatureC", field: "maxTemperature", unit: "degC", source: "USER", label: "Highest liquid temperature (°C)", kinds: LINE },
] as const;

/** The one yes/no field (C6): whether a line section can now be closed in at both ends while liquid-full. */
export const BLOCKABLE_FIELD = { key: "canBeBlockedIn", field: "canBeBlockedIn", label: "Can be closed in at both ends", kinds: LINE } as const;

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

/** A field name with its unit suffix and any "max" taken off, lower case: densityMaxKgM3 and densityKgM3 → "density". */
function stem(name: string): string {
  return name
    .toLowerCase()
    .replace(/(mm|rpm|kgm3|barg|bara|bar|psig|psia|psi|kpag|kpa|mpa|degc|degf|ft|in|c|f|k|m)$/, "")
    .replace(/max|min/g, "");
}

/**
 * Inputs whose name is a near miss of a field the tool reads (densityKgM3,
 * shutoffHead, impellerdiametermm), each with the name it meant. Such a value
 * would otherwise be dropped silently and the check run without it. Names that
 * look like no field (the platform's own keys) are left alone.
 */
export function misnamedInputs(payload: Record<string, unknown>): { given: string; meant: string }[] {
  const out: { given: string; meant: string }[] = [];
  for (const given of Object.keys(payload)) {
    if (given === "context" || INPUT_NAMES.includes(given) || blank(payload[given])) continue;
    const meant = INPUT_NAMES.find(
      (k) => k.toLowerCase() === given.toLowerCase() || (stem(given).length >= 4 && stem(k) === stem(given)),
    );
    if (meant) out.push({ given, meant });
  }
  return out;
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
    newSpec[f.field] = { value: num(v), unit: f.unit, source: f.source };
  }
  const blockable = yesNo(input.canBeBlockedIn);
  if (blockable !== undefined) newSpec[BLOCKABLE_FIELD.field] = blockable;
  const type = blank(input.changeType) ? "permanent" : input.changeType;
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

export function equipmentOptions(plant: Equipment[]): EquipmentOption[] {
  return plant.map((e) => {
    const current: Record<string, string> = {};
    for (const f of PROPOSAL_FIELDS) {
      const m = e.design[f.field];
      if (m) current[f.key] = `${m.value} ${m.unit === "degC" ? "°C" : m.unit}`;
    }
    const b = e.design[BLOCKABLE_FIELD.field] as unknown;
    if (typeof b === "boolean") current[BLOCKABLE_FIELD.key] = b ? "yes" : "no";
    return { tag: e.tag, kind: e.kind, label: e.name ? `${e.tag} · ${e.name}` : `${e.tag} · ${e.kind}`, current };
  });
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
    const m = spec[f.field] as { value?: unknown } | undefined;
    if (m && typeof m.value === "number") (out as Record<string, unknown>)[f.key] = String(m.value);
  }
  const b = spec[BLOCKABLE_FIELD.field];
  if (typeof b === "boolean") out.canBeBlockedIn = b ? "yes" : "no";
  return out;
}
