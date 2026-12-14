/**
 * The change form's fields, moved unchanged from the UI Kit panel (src/frontend/margin.tsx).
 * Mirrors PROPOSAL_FIELDS, CLOSABLE and BLOCKABLE_FIELD in backend/core/proposal.ts; a test
 * holds the two lists together.
 */
import type { EquipmentOption, Proposal } from "../types";

export const PROTECTED_KINDS = ["vessel", "exchanger", "line"];
// C6 runs on a line section or an exchanger shell.
export const CLOSABLE_KINDS = ["line", "exchanger"];
export const FIELDS: { key: string; label: string; kinds: string[] }[] = [
  { key: "impellerDiameterMm", label: "Impeller diameter (mm)", kinds: ["pump"] },
  { key: "speedRpm", label: "Speed (rpm)", kinds: ["pump"] },
  { key: "shutoffHeadM", label: "Vendor shutoff head (m)", kinds: ["pump"] },
  { key: "suctionPressureMaxBarg", label: "Max suction pressure (barg)", kinds: ["pump"] },
  { key: "densityMaxKgM3", label: "Max density (kg/m3)", kinds: ["pump"] },
  { key: "flowAtRelievingPressureM3h", label: "Vendor flow at relieving pressure, with this change in (m3/h)", kinds: ["pump"] },
  { key: "operatingPressureMaxBarg", label: "Max operating pressure (barg)", kinds: PROTECTED_KINDS },
  { key: "alarmHighBarg", label: "High-pressure alarm, PAH (barg)", kinds: PROTECTED_KINDS },
  { key: "tripHighHighBarg", label: "High-high trip, PAHH (barg)", kinds: PROTECTED_KINDS },
  { key: "designPressureBarg", label: "Design pressure (barg)", kinds: PROTECTED_KINDS },
  { key: "setPressureBarg", label: "Relief valve set pressure (barg)", kinds: ["psv"] },
  { key: "blockedInPressureBarg", label: "Pressure when closed in (barg)", kinds: CLOSABLE_KINDS },
  { key: "maxTemperatureC", label: "Highest liquid temperature (°C)", kinds: CLOSABLE_KINDS },
];

export const TYPE_OPTIONS = [
  { name: "type", value: "permanent", label: "Permanent" },
  { name: "type", value: "temporary", label: "Temporary (needs an end date)" },
];

// The C6 yes/no question for a line or an exchanger shell.
export const BLOCKABLE_OPTIONS = [
  { label: "Unchanged", value: "" },
  { label: "Yes: it can now be closed in at both ends", value: "yes" },
  { label: "No: it cannot be closed in", value: "no" },
];

/**
 * Switch the form to another item: keep what applies to every item (type, end
 * date, description) and the fields this kind of equipment has; drop the rest,
 * so a value typed for a pump is never saved on a line.
 */
export const forEquipment = (prev: Proposal, tag: string | undefined, equipment: EquipmentOption[]): Proposal => {
  const kind = equipment.find((e) => e.tag === tag)?.kind ?? "";
  const next: Proposal = { ...prev, assetTag: tag };
  for (const f of FIELDS) if (!f.kinds.includes(kind)) delete next[f.key];
  if (!CLOSABLE_KINDS.includes(kind)) delete next["canBeBlockedIn"];
  return next;
};

/** "Impeller diameter (mm)" → ["Impeller diameter", "mm"]: the datasheet's name and unit columns. */
export const splitLabel = (label: string): [string, string] => {
  const m = /^(.*) \(([^()]+)\)$/.exec(label);
  return m ? [m[1]!, m[2]!] : [label, ""];
};
