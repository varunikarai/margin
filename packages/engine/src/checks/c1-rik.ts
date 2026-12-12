/**
 * C1: replacement in kind.
 *
 * OSHA 29 CFR 1910.119(b): "Replacement in kind means a replacement which
 * satisfies the design specification." A replacement in kind needs no MOC
 * review; anything else does. The requester's label ("like-for-like") is never
 * an input: only the specification decides.
 *
 * A field is design-relevant unless it is listed as administrative
 * (default-deny). The old value of a field is the plant record's whenever the
 * record has it; a change's oldSpec only fills a gap, and is shown as
 * user-given. Derivation and cases: docs/ENGINEERING-BASIS.md#c1.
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
export const C1_VERSION = "C1-1.1.0";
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
  if (x === undefined) return "not on record";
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

/** A field whose old value in the change's oldSpec disagrees with the plant record. */
export interface OldConflict {
  field: string;
  record: unknown;
  given: unknown;
}

/** Where a field's old value came from: the plant record, or the change's oldSpec (user-given). */
export interface OldValue {
  value: unknown;
  from: "record" | "change";
}

// Own properties only: `constructor`, `toString` and `valueOf` are names no
// record or change has set, so they are unknown like any other.
function own(o: Record<string, unknown>, key: string): boolean {
  return Object.hasOwn(o, key) && o[key] !== undefined;
}

/**
 * The old value a field is compared with. The plant record wins whenever it
 * has the field; the change's oldSpec only fills a gap.
 */
export function oldValue(change: Change, equipment: Equipment, field: string): OldValue | undefined {
  if (own(equipment.design, field)) return { value: equipment.design[field], from: "record" };
  if (own(change.oldSpec, field)) return { value: change.oldSpec[field], from: "change" };
  return undefined;
}

/** Classify every field the change sets. */
export function classify(change: Change, equipment: Equipment, adminFields: readonly string[] = C1_ADMIN_FIELDS) {
  const changed: FieldDiff[] = [];
  const unknownOld: string[] = [];
  const admin: FieldDiff[] = [];
  const conflicts: OldConflict[] = [];
  const userGiven: string[] = [];
  for (const [field, next] of Object.entries(change.newSpec)) {
    const old = oldValue(change, equipment, field);
    const prev = old?.value;
    if (adminFields.includes(field)) {
      if (prev === undefined || !sameValue(prev, next)) admin.push({ field, old: prev, new: next });
      continue;
    }
    if (old?.from === "record" && own(change.oldSpec, field) && !sameValue(prev, change.oldSpec[field])) {
      conflicts.push({ field, record: prev, given: change.oldSpec[field] });
    }
    if (old?.from === "change") userGiven.push(field);
    if (prev === undefined) unknownOld.push(field);
    else if (!sameValue(prev, next)) changed.push({ field, old: prev, new: next });
  }
  return { changed, unknownOld, admin, conflicts, userGiven };
}

const USER_GIVEN_REF = "old value given in the change, not on the plant record";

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

    const { changed, unknownOld, admin, conflicts, userGiven } = classify(change, equipment);
    // Every field the change sets, with the old value it is compared with
    // ("impellerDiameter" 240 mm, "impellerDiameter.new" 260 mm). Values that
    // are not numbers with a unit (a material, a supplier) are listed as text.
    // An old value taken from the change's oldSpec is marked user-given; one
    // that disagrees with the record is listed beside it ("sealType.given").
    const inputs: Record<string, Measured> = {};
    const textInputs: Record<string, TextInput> = {};
    const list = (name: string, v: unknown, userGivenOld = false) => {
      if (v === undefined) return;
      const mark = userGivenOld ? { source: "USER" as const, ref: USER_GIVEN_REF } : {};
      if (isMeasured(v)) inputs[name] = { ...v, ...mark };
      else textInputs[name] = { value: typeof v === "string" ? v.trim() : JSON.stringify(v), ...mark };
    };
    for (const [k, v] of Object.entries(change.newSpec)) {
      const old = oldValue(change, equipment, k);
      list(k, old?.value, old?.from === "change");
      list(`${k}.new`, v);
    }
    for (const c of conflicts) list(`${c.field}.given`, c.given, true);

    const arithmetic: string[] = [];
    const notes: string[] = [];
    let status: Status;

    if (conflicts.length > 0) {
      // The change describes equipment the record does not: neither can be
      // trusted as the design specification until one is corrected.
      status = "NEEDS_DATA";
      for (const c of conflicts) {
        arithmetic.push(
          `${c.field}: old value ${show(c.given)} in the change disagrees with ${show(c.record)} on the plant record`,
        );
      }
      notes.push("Correct the old value in the change or the plant record, so both say what is installed now.");
    } else if (change.type === "temporary") {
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
    for (const f of userGiven) {
      notes.push(`${f}: old value ${show(oldValue(change, equipment, f)!.value)} is user-given (from the change), not on the plant record.`);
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
