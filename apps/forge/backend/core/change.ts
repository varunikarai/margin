/**
 * The proposed plant change, as stored on a Jira work item.
 *
 * A change lives in the issue entity property `margin.change` as JSON:
 *
 *   {
 *     "assetTag": "P-101",
 *     "type": "permanent",
 *     "newSpec": { "impellerDiameter": { "value": 260, "unit": "mm" } },
 *     "oldSpec": {}                       // optional, defaults to the plant record
 *   }
 *
 * This module turns that untrusted JSON into an engine `Change`. It never
 * guesses: anything malformed is a ChangeDataError, which the callers turn into
 * a refusal (validator) or a NEEDS_DATA answer (panel, action).
 */

import type { Change, Measured } from "@margin/engine";

export const CHANGE_PROPERTY = "margin.change";

export class ChangeDataError extends Error {
  override name = "ChangeDataError";
}

const SOURCES = new Set(["VENDOR", "DATASHEET", "ESTIMATE", "USER"]);

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** A spec value is either a measured quantity or a plain string/number/boolean. */
function specValue(field: string, raw: unknown): unknown {
  if (typeof raw === "string" || typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) throw new ChangeDataError(`${field} must be a finite number`);
    return raw;
  }
  if (isPlainObject(raw) && "value" in raw) {
    const { value, unit, source, ref } = raw;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new ChangeDataError(`${field}.value must be a finite number, got ${JSON.stringify(value)}`);
    }
    if (typeof unit !== "string" || unit.trim() === "") {
      throw new ChangeDataError(`${field}.unit must be a non-empty string`);
    }
    const m: Measured = { value, unit: unit.trim(), source: "USER" };
    if (source !== undefined) {
      if (typeof source !== "string" || !SOURCES.has(source)) {
        throw new ChangeDataError(`${field}.source must be one of ${[...SOURCES].join(", ")}`);
      }
      m.source = source as Measured["source"];
    }
    if (typeof ref === "string") m.ref = ref;
    return m;
  }
  throw new ChangeDataError(`${field} must be a number, a string or {value, unit}, got ${JSON.stringify(raw)}`);
}

/**
 * Every newSpec field a check reads. C1 counts any other name as design-relevant
 * (default-deny), so "material" is right to stay NEEDS_MOC; only a near-miss of
 * one of these is refused below.
 */
const CHECKED_FIELDS: readonly string[] = [
  "impellerDiameter", "impellerDiameterMaxForCasing", "speed", "shutoffHead", "suctionPressureMax", "densityMax",
  "flowAtRelievingPressure", "operatingPressureMax", "alarmHigh", "tripHighHigh", "designPressure", "setPressure",
  "ratedCapacity", "reliefBasis", "blockedInPressure", "blockedInTemperature", "maxTemperature", "canBeBlockedIn",
  "thermalExpansionCoeff", "bulkModulus", "compressibility",
];

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * The checked field a newSpec name almost spells, if any. A misspelt one is
 * never read: P-101 at "impellorDiameter" 300 mm came back NEEDS_MOC, allowed,
 * with C2 never run. Same letters in another case or with _ - or spaces, or one
 * letter off (two in a name of eight or more), counts as a near miss.
 */
export function nearMiss(name: string): string | undefined {
  if (CHECKED_FIELDS.includes(name)) return undefined;
  const p = plain(name);
  return CHECKED_FIELDS.find((f) => {
    const q = plain(f);
    return p === q || editDistance(p, q) <= (Math.min(p.length, q.length) >= 8 ? 2 : 1);
  });
}

function spec(name: string, raw: unknown): Record<string, unknown> {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) throw new ChangeDataError(`${name} must be an object of field → value`);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) out[k] = specValue(`${name}.${k}`, v);
  return out;
}

/**
 * Parse the stored property into an engine Change. `id` is the work item key,
 * so the verdict names the item it was computed for.
 */
export function parseChange(id: string, raw: unknown): Change {
  if (raw === undefined || raw === null) {
    throw new ChangeDataError(`${id} has no proposed change recorded (property ${CHANGE_PROPERTY} is missing)`);
  }
  if (!isPlainObject(raw)) throw new ChangeDataError(`${CHANGE_PROPERTY} must be a JSON object`);
  // Values under any other name (proposedSetpoints, a misspelt newSpec) would be dropped and the rest
  // approved without them: E-101 with its alarm at 50 barg written that way came back PASS, allowed.
  for (const [k, v] of Object.entries(raw)) {
    if (k !== "newSpec" && k !== "oldSpec" && typeof v === "object" && v !== null && Object.keys(v).length > 0) {
      throw new ChangeDataError(`the change has values under ${JSON.stringify(k.slice(0, 60))}, which is never checked. Put every new value in newSpec`);
    }
  }
  const { assetTag, type, summary } = raw;
  if (typeof assetTag !== "string" || assetTag.trim() === "") {
    throw new ChangeDataError("assetTag must name the equipment, e.g. \"P-101\"");
  }
  const t = type ?? "permanent";
  if (t !== "permanent" && t !== "temporary") throw new ChangeDataError(`type must be "permanent" or "temporary"`);
  const newSpec = spec("newSpec", raw["newSpec"]);
  if (Object.keys(newSpec).length === 0) throw new ChangeDataError("newSpec is empty: the change sets nothing");
  for (const k of Object.keys(newSpec)) {
    const meant = nearMiss(k);
    if (meant) {
      throw new ChangeDataError(`newSpec has ${JSON.stringify(k.slice(0, 60))}, which no check reads. Did you mean ${meant}? Correct the field name`);
    }
  }
  // Notes alone would be checked against nothing and a permanent change would PASS ("within the
  // limits checked"), whatever they say. The panel and check_change refuse it in buildChange; this
  // covers a change written over REST. A temporary one still has its end date checked (C4).
  if (t === "permanent" && Object.keys(newSpec).every((k) => k === "notes")) {
    throw new ChangeDataError(
      "the change sets no design value; newSpec.notes is recorded, never checked. Set the new value in its own newSpec field",
    );
  }
  // An end date read as a permanent change is never checked: C4 runs only on a temporary one.
  // P-102 at 250 mm with an expiry of 2020-01-01 and no type came back NEEDS_MOC, allowed, where
  // as temporary it is BLOCK (past its end). buildChange refuses this for the panel and the tools;
  // this covers a change written over REST, and an end date on a change that says it is permanent.
  const expiry = raw["expiry"];
  if (expiry !== undefined && expiry !== null && expiry !== "" && t !== "temporary") {
    throw new ChangeDataError(
      type === undefined || type === null
        ? 'the change has an end date (expiry) but no type. Set type "temporary" to check it against that end date, or remove the expiry'
        : 'a permanent change has an end date (expiry). Set type "temporary" to check it against that end date, or remove the expiry',
    );
  }
  const change: Change = {
    id,
    assetTag: assetTag.trim(),
    type: t,
    oldSpec: spec("oldSpec", raw["oldSpec"]),
    newSpec,
  };
  if (typeof summary === "string") change.summary = summary;
  if (typeof raw["expiry"] === "string") change.expiry = raw["expiry"];
  return change;
}
