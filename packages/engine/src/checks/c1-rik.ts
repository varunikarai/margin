/**
 * C1: replacement in kind.
 *
 * OSHA 29 CFR 1910.119(b): "Replacement in kind means a replacement which
 * satisfies the design specification." A replacement in kind needs no MOC
 * review; anything else does. The requester's label ("like-for-like") is never
 * an input: only the specification decides.
 *
 * A field is design-relevant unless it is listed as administrative
 * (default-deny). Derivation and cases: docs/ENGINEERING-BASIS.md#c1.
 */

import {
  type Change,
  type Check,
  type CheckResult,
  type Equipment,
  type Measured,
  type Status,
  type TextInput,
  EngineInputError,
} from "../contracts.ts";
import { UnitError, q, sameDim } from "../units.ts";

export const C1_ID = "C1";
export const C1_VERSION = "C1-1.0.0";
export const C1_FORMULA =
  "replacement in kind  ⇔  type = permanent  ∧  every design-relevant field in newSpec equals its old value";

/** Fields that never form part of the design specification. Site-configurable later. */
export const C1_ADMIN_FIELDS: readonly string[] = [
  "supplier",
  "purchaseOrder",
  "workOrder",
  "requestedBy",
  "notes",
  "label",
];

const CITATIONS = [
  "OSHA 29 CFR 1910.119(b) definition of replacement in kind",
  "OSHA 29 CFR 1910.119(l)(1) management of change",
  "OISD-GDN-178 Guidelines on Management of Change",
];

/** Equal within one part in 10^9, as everywhere else in the engine. */
const REL_TOL = 1e-9;

function isMeasured(x: unknown): x is Measured {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as Measured).value === "number" &&
    typeof (x as Measured).unit === "string"
  );
}

function show(x: unknown): string {
  if (isMeasured(x)) return `${x.value} ${x.unit}`;
  if (typeof x === "string") return `"${x.trim()}"`;
  return JSON.stringify(x);
}

/** Do two specification values denote the same thing? */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isMeasured(a) && isMeasured(b)) {
    let qa, qb;
    try {
      qa = q(a.value, a.unit);
      qb = q(b.value, b.unit);
    } catch (e) {
      if (e instanceof UnitError) return a.unit === b.unit && a.value === b.value;
      throw e;
    }
    if (!sameDim(qa.dim, qb.dim)) return false;
    return Math.abs(qa.si - qb.si) <= REL_TOL * Math.max(Math.abs(qa.si), Math.abs(qb.si));
  }
  if (typeof a === "string" && typeof b === "string") return a.trim() === b.trim();
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= REL_TOL * Math.max(Math.abs(a), Math.abs(b));
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface FieldDiff {
  field: string;
  old: unknown;
  new: unknown;
}

/** Classify every field the change sets. */
export function classify(change: Change, equipment: Equipment, adminFields: readonly string[] = C1_ADMIN_FIELDS) {
  const changed: FieldDiff[] = [];
  const unknownOld: string[] = [];
  const admin: FieldDiff[] = [];
  for (const [field, next] of Object.entries(change.newSpec)) {
    const prev = field in change.oldSpec ? change.oldSpec[field] : equipment.design[field];
    if (adminFields.includes(field)) {
      if (prev === undefined || !sameValue(prev, next)) admin.push({ field, old: prev, new: next });
      continue;
    }
    if (prev === undefined) unknownOld.push(field);
    else if (!sameValue(prev, next)) changed.push({ field, old: prev, new: next });
  }
  return { changed, unknownOld, admin };
}

export const C1: Check = {
  id: C1_ID,
  version: C1_VERSION,
  title: "Replacement in kind",

  appliesTo(change, plant) {
    return plant.some((e) => e.tag === change.assetTag);
  },

  run(change: Change, plant: Equipment[]): CheckResult {
    const equipment = plant.find((e) => e.tag === change.assetTag);
    if (!equipment) throw new EngineInputError(`Unknown equipment ${change.assetTag}`);

    const { changed, unknownOld, admin } = classify(change, equipment);
    // Every field the change sets, with the old value it is compared with
    // ("impellerDiameter" 240 mm, "impellerDiameter.new" 260 mm). Values that
    // are not numbers with a unit (a material, a supplier) are listed as text.
    const inputs: Record<string, Measured> = {};
    const textInputs: Record<string, TextInput> = {};
    const list = (name: string, v: unknown) => {
      if (v === undefined) return;
      if (isMeasured(v)) inputs[name] = v;
      else textInputs[name] = { value: typeof v === "string" ? v.trim() : JSON.stringify(v) };
    };
    for (const [k, v] of Object.entries(change.newSpec)) {
      list(k, k in change.oldSpec ? change.oldSpec[k] : equipment.design[k]);
      list(`${k}.new`, v);
    }

    const arithmetic: string[] = [];
    const notes: string[] = [];
    let status: Status;

    if (change.type === "temporary") {
      status = "NEEDS_MOC";
      arithmetic.push(`${change.assetTag}: temporary change, so it is a change, not a replacement in kind.`);
      notes.push("C4 tracks the time limit of this temporary change.");
    } else if (changed.length > 0) {
      status = "NEEDS_MOC";
      for (const d of changed) {
        arithmetic.push(`${d.field}: ${show(d.old)} → ${show(d.new)}  (differs from the design specification)`);
      }
    } else if (unknownOld.length > 0) {
      status = "NEEDS_DATA";
      for (const f of unknownOld) {
        arithmetic.push(`${f}: new value ${show(change.newSpec[f])}, no old value on record`);
      }
      notes.push("Record the old value (datasheet or previous spec) so the change can be compared with the design.");
    } else {
      status = "PASS";
      arithmetic.push(`${change.assetTag}: every design-relevant field matches the design specification.`);
      notes.push("Replacement in kind: no MOC review required by this check.");
    }
    for (const d of admin) arithmetic.push(`${d.field}: ${show(d.old)} → ${show(d.new)}  (administrative, ignored)`);
    if (change.summary && /like[- ]for[- ]like|same as before|in kind/i.test(change.summary)) {
      notes.push(`Requester's label "${change.summary}" was not used: only the specification decides.`);
    }

    return {
      checkId: C1_ID,
      status,
      inputs,
      textInputs,
      outputs: {},
      formula: C1_FORMULA,
      formulaVersion: C1_VERSION,
      arithmetic,
      estimate: false,
      citations: CITATIONS,
      notes,
    };
  },
};
