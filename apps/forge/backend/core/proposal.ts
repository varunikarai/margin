/**
 * A proposed change as a person enters it (panel form, Rovo action, MCP tool),
 * turned into the change JSON stored in `margin.change`. Pure: no Forge APIs.
 *
 * Only the fields given are set; a blank field means "unchanged". Every result
 * goes through parseChange before it is stored or checked, so malformed input
 * is refused with a message instead of being guessed at.
 */

import type { Equipment } from "@margin/engine";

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
}

/** Form field → engine field, unit, and the source a value typed here has. */
export const PROPOSAL_FIELDS = [
  { key: "impellerDiameterMm", field: "impellerDiameter", unit: "mm", source: "USER", label: "Impeller diameter (mm)" },
  { key: "speedRpm", field: "speed", unit: "rpm", source: "USER", label: "Speed (rpm)" },
  { key: "shutoffHeadM", field: "shutoffHead", unit: "m", source: "VENDOR", label: "Vendor shutoff head (m)" },
  { key: "suctionPressureMaxBarg", field: "suctionPressureMax", unit: "barg", source: "USER", label: "Max suction pressure (barg)" },
  { key: "densityMaxKgM3", field: "densityMax", unit: "kg/m3", source: "USER", label: "Max density (kg/m3)" },
] as const;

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
  // A description is administrative: recorded with the change, never a design value.
  if (!blank(input.description)) newSpec["notes"] = String(input.description).trim();
  const change: Record<string, unknown> = {
    assetTag: typeof input.assetTag === "string" ? input.assetTag.trim() : input.assetTag,
    type: blank(input.changeType) ? "permanent" : input.changeType,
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
export function equipmentOptions(plant: Equipment[]): EquipmentOption[] {
  return plant.map((e) => {
    const current: Record<string, string> = {};
    for (const f of PROPOSAL_FIELDS) {
      const m = e.design[f.field];
      if (m) current[f.key] = `${m.value} ${m.unit}`;
    }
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
  return out;
}
