/**
 * B7: compounding. The joint evaluation of every open change on one pressure
 * path, so two changes that are each allowed alone cannot both be approved when
 * together they exceed a limit.
 *
 * It is a wrapper, not a new check: it builds the combined state (the plant as
 * it stands with every open change on the path in force) and runs the existing
 * pressure checks (C2, C3, C5, C6) on it, unchanged. Each check's own formula,
 * version and verdict rules apply; only the inputs are joint.
 * Rules and their reasons: docs/ENGINEERING-BASIS.md#b7.
 */

import {
  type Change,
  type Check,
  type CheckResult,
  type EngineConfig,
  type Equipment,
  type Measured,
  type ReliefBasis,
  type Status,
  DEFAULT_CONFIG,
  EngineInputError,
  STATUS_SEVERITY,
} from "./contracts.ts";
import { C1_ADMIN_FIELDS } from "./checks/c1-rik.ts";
import { C2 } from "./checks/c2-shutoff.ts";
import { C3 } from "./checks/c3-setpoints.ts";
import { C5 } from "./checks/c5-relief.ts";
import { raisesFlow } from "./checks/relief.ts";
import { C6 } from "./checks/c6-thermal.ts";
import { parseInstant } from "./time.ts";

export const JOINT_VERSION = "J-1.3.0";

/** The checks whose limits two changes can share. C1 and C4 judge one change on its own. */
export const JOINT_CHECKS: readonly Check[] = [C2, C3, C5, C6];

const FLOW = "flowAtRelievingPressure";

/** One check run on the combined state of one asset. */
export interface JointRun {
  assetTag: string;
  /** The changes whose fields make up this asset's combined state, sorted by id. */
  changeIds: string[];
  /** The check's own result on the combined state; its arithmetic opens with the joint lines. */
  result: CheckResult;
  /** The same check on each of those changes alone, against the plant record. */
  alone: Record<string, Status>;
}

export interface JointVerdict {
  /** The change being evaluated (the one about to be approved). */
  changeId: string;
  status: Status;
  formulaVersion: string;
  /** Every equipment tag on the pressure path of the candidate, sorted. */
  pathTags: string[];
  /** The other open changes on that path, sorted by id. Empty: nothing compounds. */
  contributing: string[];
  /** Fields two changes set to different values. Any one makes the verdict NEEDS_DATA. */
  conflicts: string[];
  runs: JointRun[];
  arithmetic: string[];
  computedAt: string;
}

/**
 * The pressure path of an asset: every group made of one item and the items it
 * can pressurise (`downstream`) that the asset belongs to (a relief valve
 * belongs where the items it protects belong), and the relief valve named in
 * the relief basis of each item in those groups.
 */
export function pressurePath(assetTag: string, plant: Equipment[]): string[] {
  const seeds = new Set<string>([assetTag]);
  for (const e of plant) if (e.reliefBasis?.psvTag === assetTag) seeds.add(e.tag);
  const tags = new Set<string>(seeds);
  for (const root of plant) {
    const group = [root.tag, ...(root.downstream ?? [])];
    if (group.some((t) => seeds.has(t))) for (const t of group) tags.add(t);
  }
  for (const t of [...tags]) {
    const psv = plant.find((e) => e.tag === t)?.reliefBasis?.psvTag;
    if (psv) tags.add(psv);
  }
  return [...tags].sort(byCodeUnit);
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Equality of two JSON values: same type, same numbers and strings, same keys. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => sameValue(x, bb[i]));
  }
  const ka = Object.keys(a as object).sort(byCodeUnit);
  const kb = Object.keys(b as object).sort(byCodeUnit);
  return (
    ka.length === kb.length &&
    ka.every((k, i) => k === kb[i] && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

function isReliefBasis(x: unknown): x is ReliefBasis {
  const b = x as Partial<ReliefBasis> | null;
  return typeof b === "object" && b !== null && typeof b.psvTag === "string" && Array.isArray(b.scenariosCovered) && b.scenariosCovered.every((t) => typeof t === "string");
}

function isMeasured(x: unknown): x is Measured {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as Measured).value === "number" &&
    Number.isFinite((x as Measured).value) &&
    typeof (x as Measured).unit === "string"
  );
}

function show(x: unknown): string {
  return isMeasured(x) ? `${x.value} ${x.unit}` : JSON.stringify(x);
}

/** The value already on the plant record: for a quantity, the same number in the same unit (the source may differ). */
function asRecorded(v: unknown, recorded: unknown): boolean {
  if (isMeasured(v) && isMeasured(recorded)) return v.value === recorded.value && v.unit === recorded.unit;
  return sameValue(v, recorded);
}

/** What a change sets: its new values and its proposed setpoints, which win where it gives both, as in C3. */
function fieldsOf(c: Change): Record<string, unknown> {
  return { ...c.newSpec, ...(c.proposedSetpoints ?? {}) };
}

/**
 * Merge the fields several changes set on one item; a field two changes set differently is a
 * conflict. Two cases are not: an administrative field (a supplier, a note), which
 * no limit depends on, and a change that keeps the value on record (a like-for-like
 * replacement) beside one that changes it: the new value is the one to check.
 */
function mergeFields(
  tag: string,
  changes: Change[],
  record: Readonly<Record<string, unknown>>,
  conflicts: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const from: Record<string, string> = {};
  for (const c of changes) {
    for (const [k, v] of Object.entries(fieldsOf(c))) {
      const recorded = Object.hasOwn(record, k) ? record[k] : undefined;
      if (!Object.hasOwn(out, k) || (asRecorded(out[k], recorded) && !asRecorded(v, recorded))) {
        out[k] = v;
        from[k] = c.id;
      } else if (!sameValue(out[k], v) && !asRecorded(v, recorded) && !C1_ADMIN_FIELDS.includes(k)) {
        conflicts.push(
          `${tag}.${k}: ${from[k]} sets ${show(out[k])}, ${c.id} sets ${show(v)}; one item cannot have both`,
        );
      }
    }
  }
  return out;
}

function describe(c: Change): string {
  const parts = Object.entries(fieldsOf(c)).map(([k, v]) => `${k} ${show(v)}`);
  return `${c.id} (${c.type}${parts.length > 0 ? `: ${parts.join(", ")}` : ""})`;
}

/**
 * Evaluate a change together with the other open changes on its pressure path.
 *
 * `open` is every change still in force or awaiting approval that the caller
 * wants counted (the app passes the approved, not yet closed changes; an
 * overdue temporary change is still physically in place, so it counts). The
 * candidate may appear in it; it is counted once. Changes off the path are
 * ignored. A pure function: same inputs, same verdict.
 */
export function evaluateJoint(
  candidate: Change,
  open: readonly Change[],
  plant: Equipment[],
  config: EngineConfig = DEFAULT_CONFIG,
  now?: Date,
): JointVerdict {
  if (now === undefined) {
    if (config.now === undefined) now = new Date();
    else {
      const parsed = parseInstant(config.now);
      if (parsed === undefined) throw new EngineInputError(`now has no UTC offset (Z or ±HH:MM), so it names no instant: ${JSON.stringify(config.now)}`);
      now = parsed;
    }
  }
  if (Number.isNaN(now.getTime())) throw new EngineInputError(`now is not a valid time: ${String(config.now)}`);
  const cfg: EngineConfig = { ...config, now: now.toISOString() };
  const path = pressurePath(candidate.assetTag, plant);
  const onPath = new Set(path);

  const seen = new Set<string>([candidate.id]);
  const others: Change[] = [];
  for (const c of open) {
    if (seen.has(c.id) || !onPath.has(c.assetTag)) continue;
    seen.add(c.id);
    others.push(c);
  }
  others.sort((a, b) => byCodeUnit(a.id, b.id));
  const contributing = others.map((c) => c.id);

  const at = now.toISOString();
  const base = (status: Status, arithmetic: string[], conflicts: string[] = [], runs: JointRun[] = []): JointVerdict => ({
    changeId: candidate.id,
    status,
    formulaVersion: JOINT_VERSION,
    pathTags: path,
    contributing,
    conflicts,
    runs,
    arithmetic,
    computedAt: at,
  });

  if (others.length === 0) {
    return base("PASS", [`No other open change on the pressure path of ${candidate.assetTag} (${path.join(", ")}): nothing compounds, the change's own verdict stands.`]);
  }

  // Combined state per asset: every change on that asset, merged field by field.
  const all = [candidate, ...others].sort((a, b) => byCodeUnit(a.id, b.id));
  const byAsset = new Map<string, Change[]>();
  for (const c of all) byAsset.set(c.assetTag, [...(byAsset.get(c.assetTag) ?? []), c]);
  const conflicts: string[] = [];
  const merged = new Map<string, Change>();
  for (const tag of [...byAsset.keys()].sort(byCodeUnit)) {
    const cs = byAsset.get(tag)!;
    const item = plant.find((e) => e.tag === tag);
    const newSpec = mergeFields(tag, cs, { ...item?.design, reliefBasis: item?.reliefBasis }, conflicts);
    merged.set(tag, {
      id: cs.map((c) => c.id).join(" + "),
      assetTag: tag,
      type: cs.some((c) => c.type === "temporary") ? "temporary" : "permanent",
      summary: `combined state of ${cs.map((c) => c.id).join(", ")}`,
      oldSpec: {},
      newSpec,
    });
  }
  const header = `Open changes on the pressure path of ${candidate.assetTag}: ${all.map(describe).join("; ")}.`;
  if (conflicts.length > 0) {
    return base(
      "NEEDS_DATA",
      [header, ...conflicts.map((c) => `${c} → the combined state is not defined`), "Close or withdraw one of them, or make them agree, and re-run."],
      conflicts,
    );
  }

  // Each asset's checks run on its combined change, against the plant with the
  // other assets' combined numbers in force. The asset's own record is not
  // overlaid: its combined change carries its new values, and its record stays
  // the reference (C2 scales the shutoff head from the impeller on record).
  const runs: JointRun[] = [];
  for (const [tag, whole] of merged) {
    const overlays: string[] = [];
    // J-1.3.0: a flow at relieving pressure one change gives holds for that
    // change. With another in that raises the flow and does not give its own,
    // it is a lower bound, so it is read as the record is: never as the
    // combined pump's flow.
    const { [FLOW]: flow, ...rest } = whole.newSpec;
    const own = plant.find((e) => e.tag === tag);
    const raisedBy = own && isMeasured(flow) ? byAsset.get(tag)!.filter((c) => !Object.hasOwn(fieldsOf(c), FLOW) && raisesFlow(c, own)) : [];
    const change: Change = raisedBy.length > 0 ? { ...whole, newSpec: rest } : whole;
    if (raisedBy.length > 0) overlays.push(`${tag}.${FLOW} ${show(flow)} read as a lower bound (given without ${raisedBy.map((c) => c.id).join(", ")})`);
    const jointPlant = plant.map((e) => {
      if (e.tag === tag && raisedBy.length > 0) return { ...e, design: { ...e.design, [FLOW]: flow as Measured } };
      const m = merged.get(e.tag);
      if (!m || e.tag === tag) return e;
      const design = { ...e.design };
      const next: Equipment = { ...e, design };
      const by = (k: string) => byAsset.get(e.tag)!.filter((c) => Object.hasOwn(fieldsOf(c), k)).map((c) => c.id).join(", ");
      for (const [k, v] of Object.entries(m.newSpec)) {
        // J-1.2.0: what the checks read off another item is laid over too, not
        // only its numbers: a relief basis an approved change removes or
        // rewrites (C2, C5, C6 read it), its routing, and true/false facts
        // such as canBeBlockedIn. Free text is not read by any check.
        if (isMeasured(v)) {
          design[k] = v;
          overlays.push(`${e.tag}.${k} = ${show(v)} (${by(k)})`);
        } else if (k === "reliefBasis") {
          if (v === null) delete next.reliefBasis;
          else if (isReliefBasis(v)) next.reliefBasis = v;
          else throw new EngineInputError(`${e.tag}: reliefBasis in ${by(k)} must be a relief valve tag and a list of scenarios`);
          overlays.push(`${e.tag}.reliefBasis = ${v === null ? "removed" : JSON.stringify(v)} (${by(k)})`);
        } else if (k === "downstream" && Array.isArray(v)) {
          next.downstream = v as string[];
          overlays.push(`${e.tag}.downstream = ${(v as string[]).join(", ")} (${by(k)})`);
        } else if (typeof v === "boolean") {
          (design as Record<string, unknown>)[k] = v;
          overlays.push(`${e.tag}.${k} = ${v} (${by(k)})`);
        }
      }
      return next;
    });
    const ids = byAsset.get(tag)!.map((c) => c.id);
    for (const check of JOINT_CHECKS) {
      if (!check.appliesTo(change, jointPlant)) continue;
      const r = check.run(change, jointPlant, cfg);
      const alone: Record<string, Status> = {};
      for (const c of byAsset.get(tag)!) {
        if (check.appliesTo(c, plant)) alone[c.id] = check.run(c, plant, cfg).status;
      }
      const lines = [
        `Combined state of ${tag}: ${ids.join(" + ")}${overlays.length > 0 ? `, with ${overlays.join("; ")}` : ""}.`,
      ];
      const aloneIds = Object.keys(alone);
      if (aloneIds.length > 0) lines.push(`Alone: ${aloneIds.map((id) => `${id} ${alone[id]}`).join(", ")}. Together: ${r.status}.`);
      runs.push({ assetTag: tag, changeIds: ids, result: { ...r, arithmetic: [...lines, ...r.arithmetic] }, alone });
    }
  }

  const status = runs.reduce<Status>(
    (worst, run) => (STATUS_SEVERITY[run.result.status] > STATUS_SEVERITY[worst] ? run.result.status : worst),
    "PASS",
  );
  const arithmetic = [header];
  if (runs.length === 0) arithmetic.push("No pressure check applies to the combined state, so nothing compounds.");
  for (const run of runs) arithmetic.push(`${run.result.checkId} on ${run.assetTag} (${run.changeIds.join(" + ")}): ${run.result.status}`);
  const compounded = runs.filter((run) => {
    const alone = Object.values(run.alone).map((s) => STATUS_SEVERITY[s]);
    return alone.length > 0 && STATUS_SEVERITY[run.result.status] > Math.max(...alone);
  });
  for (const run of compounded) {
    arithmetic.push(
      `${run.result.checkId} on ${run.assetTag}: ${Object.entries(run.alone).map(([id, s]) => `${id} ${s}`).join(", ")} alone, ${run.result.status} together.`,
    );
  }
  return base(status, arithmetic, [], runs);
}
