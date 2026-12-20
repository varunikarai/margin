/**
 * Verdict history: one record per engine run on a work item, and the pure
 * logic around it (hashing, replay, "was the approved change edited later?").
 * No Forge APIs here; the store lives in ../history.ts.
 *
 * A record holds enough to re-do the check without trusting anything else:
 * the change JSON exactly as checked, the hash of the plant data used (the
 * data itself is stored once per hash), the engine and formula versions, and
 * the result line by line. Replay re-runs the engine on the stored input and
 * plant data at the recorded instant and compares the results.
 */

import { createHash, randomUUID } from "node:crypto";
import type { Equipment, Status } from "@margin/engine";
import { parseChange } from "./change.ts";
import { BLOCKABLE_FIELD, PROPOSAL_FIELDS } from "./proposal.ts";
import { FIELD_LABELS } from "./records.ts";
import { assessRaw } from "./assess.ts";
import { type ApprovedChange, withApproved } from "./together.ts";
import type { Assessment, LimitLine } from "./verdict.ts";

/** Which surface ran the engine. */
export type Surface =
  | "validator" // the approval transition (into Approved, or into Done on another workflow)
  | "close-validator" // the MOC workflow's Close transition (C4 decides)
  | "panel-save" // a person saved the change in the panel
  | "panel-recheck" // a person pressed Re-check
  | "panel-view" // the panel saw a version of the change it had not recorded yet
  | "check_change" // Rovo action or MCP tool, by work item key
  | "explain_verdict" // Rovo action or MCP tool, by work item key
  | "verdict-comment" // the verdict was posted as a comment (Rovo agent action)
  | "moc-package"; // the MOC package was written to Confluence (panel, Rovo action or MCP tool)

export interface Actor {
  /** Atlassian account that triggered the run, when Jira tells us. */
  accountId?: string;
}

export interface RecordedCheck {
  checkId: string;
  status: Status;
  formulaVersion: string;
  estimate: boolean;
  arithmetic: string[];
}

export interface VerdictRecord {
  id: string;
  issueKey: string;
  /** ISO instant the engine ran at (its clock for C4). */
  at: string;
  surface: Surface;
  actor: Actor;
  transition?: { from?: string; to?: string };
  /** The change JSON exactly as checked; null when none was recorded. */
  change: unknown;
  changeHash: string;
  plantHash: string;
  engineVersion: string;
  status: Status;
  allowed: boolean;
  headline: string;
  limits: LimitLine[];
  checks: RecordedCheck[];
  /** The approved changes on the same pressure path this run was checked together with, as read; absent when there were none. */
  together?: ApprovedChange[];
}

/** JSON with object keys sorted at every level, so equal data hashes equally. */
export function canonicalJson(x: unknown): string {
  if (x === undefined) return "null";
  if (Array.isArray(x)) return `[${x.map(canonicalJson).join(",")}]`;
  if (x !== null && typeof x === "object") {
    const entries = Object.entries(x as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(x);
}

export function hashOf(x: unknown): string {
  return createHash("sha256").update(canonicalJson(x)).digest("hex");
}

/**
 * Hash of what the engine checks, not of how the JSON was written: the same
 * values typed into the panel ({value, unit, source: "USER"}) and seeded over
 * REST ({value, unit}) hash the same. The description is left out; it is
 * recorded but never used as a design value. A change that does not parse is
 * hashed as raw JSON.
 */
export function changeHash(raw: unknown): string {
  try {
    const c = parseChange("change", raw);
    return hashOf({ assetTag: c.assetTag, type: c.type, expiry: c.expiry, oldSpec: c.oldSpec, newSpec: c.newSpec, setpoints: c.proposedSetpoints });
  } catch {
    return hashOf(raw ?? null);
  }
}

export interface RecordInput {
  /** Fixed id (see viewRecordId); otherwise a new unique one. */
  id?: string;
  issueKey: string;
  surface: Surface;
  actor: Actor;
  transition?: { from?: string; to?: string };
  raw: unknown;
  plant: Equipment[];
  assessment: Assessment;
  together?: ApprovedChange[];
}

export function buildRecord(i: RecordInput): VerdictRecord {
  const a = i.assessment;
  const at = new Date(a.computedAt).toISOString();
  const rec: VerdictRecord = {
    id: i.id ?? `${i.issueKey}:${at}:${randomUUID().slice(0, 8)}`,
    issueKey: i.issueKey,
    at,
    surface: i.surface,
    actor: i.actor.accountId ? { accountId: i.actor.accountId } : {},
    change: i.raw === undefined ? null : i.raw,
    changeHash: changeHash(i.raw),
    plantHash: hashOf(i.plant),
    engineVersion: a.engineVersion,
    status: a.status,
    allowed: a.allowed,
    headline: a.headline,
    limits: a.limits,
    checks: a.checks.map((c) => ({
      checkId: c.checkId,
      status: c.status,
      formulaVersion: c.formulaVersion,
      estimate: c.estimate,
      arithmetic: c.arithmetic,
    })),
  };
  if (i.transition) rec.transition = i.transition;
  if (i.together?.length) rec.together = i.together;
  return rec;
}

/** Short summary of a verdict, for the replay answer. */
export interface VerdictSummary {
  status: Status;
  allowed: boolean;
  headline: string;
  engineVersion: string;
}

export interface ReplayResult {
  /** True when the replay gives the recorded result, check by check, line by line. */
  reproduced: boolean;
  differences: string[];
  replayed: VerdictSummary;
  /** The same stored change checked with today's plant data and today's clock. */
  today: VerdictSummary;
  todayMatches: boolean;
  /** Plant data used for "today" differs from the recorded snapshot. */
  plantChangedSince: boolean;
}

function summary(a: Assessment): VerdictSummary {
  return { status: a.status, allowed: a.allowed, headline: a.headline, engineVersion: a.engineVersion };
}

function compare(rec: VerdictRecord, a: Assessment): string[] {
  const out: string[] = [];
  if (rec.status !== a.status) out.push(`verdict: recorded ${rec.status}, replay gives ${a.status}`);
  const word = (b: boolean) => (b ? "allowed" : "refused");
  if (rec.allowed !== a.allowed) out.push(`approval: recorded ${word(rec.allowed)}, replay gives ${word(a.allowed)}`);
  if (rec.engineVersion && a.engineVersion && rec.engineVersion !== a.engineVersion) {
    out.push(`engine: recorded ${rec.engineVersion}, replay ran ${a.engineVersion}`);
  }
  const replayed = new Map(a.checks.map((c) => [c.checkId, c]));
  for (const c of rec.checks) {
    const r = replayed.get(c.checkId);
    if (!r) {
      out.push(`${c.checkId}: recorded ${c.status}, not run on replay`);
      continue;
    }
    replayed.delete(c.checkId);
    if (r.status !== c.status) out.push(`${c.checkId}: recorded ${c.status}, replay gives ${r.status}`);
    if (r.formulaVersion !== c.formulaVersion) {
      out.push(`${c.checkId} formula: recorded ${c.formulaVersion}, replay ran ${r.formulaVersion}`);
    }
    if (canonicalJson(r.arithmetic) !== canonicalJson(c.arithmetic)) {
      const i = c.arithmetic.findIndex((line, n) => r.arithmetic[n] !== line);
      const n = i === -1 ? c.arithmetic.length : i;
      out.push(`${c.checkId} arithmetic differs at step ${n + 1}: recorded "${c.arithmetic[n] ?? "(none)"}", replay "${r.arithmetic[n] ?? "(none)"}"`);
    }
  }
  for (const r of replayed.values()) out.push(`${r.checkId}: not recorded, replay gives ${r.status}`);
  return out;
}

/**
 * Re-run the engine on a stored record.
 *
 * `snapshot` is the plant data stored under the record's plantHash. The replay
 * runs at the recorded instant, so a time-dependent check (C4) sees the same
 * clock. `today` is the same stored change against `current` plant data at `now`.
 */
export function replay(
  rec: VerdictRecord,
  snapshot: Equipment[],
  now: Date = new Date(),
  current: Equipment[] = snapshot,
): ReplayResult {
  const raw = rec.change === null ? undefined : rec.change;
  // The approved changes that counted are part of the record, so they count again here.
  const check = (p: Equipment[], at: Date) => withApproved(assessRaw(rec.issueKey, raw, p, at), raw, rec.together ?? [], p).assessment;
  const replayed = check(snapshot, new Date(rec.at));
  const differences: string[] = [];
  if (hashOf(snapshot) !== rec.plantHash) differences.push("plant data: snapshot hash does not match the recorded hash");
  // Records from before the hash covered the parsed change carry the raw-JSON hash.
  if (changeHash(rec.change) !== rec.changeHash && hashOf(rec.change) !== rec.changeHash) differences.push("change: stored input does not match the recorded hash");
  differences.push(...compare(rec, replayed));
  const today = check(current, now);
  return {
    reproduced: differences.length === 0,
    differences,
    replayed: summary(replayed),
    today: summary(today),
    todayMatches: today.status === rec.status && today.allowed === rec.allowed,
    plantChangedSince: hashOf(current) !== rec.plantHash,
  };
}

function newestFirst(records: VerdictRecord[]): VerdictRecord[] {
  return [...records].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export interface ApprovalState {
  /** The latest transition the validator let through, if any. */
  approved?: VerdictRecord;
  /** The change on the item is not the change that was approved. */
  changeEdited: boolean;
  /** The plant data is not the data the approval was checked against. */
  plantChanged: boolean;
}

export function approvalState(records: VerdictRecord[], currentChangeHash: string, currentPlantHash: string): ApprovalState {
  const approved = newestFirst(records).find((r) => r.surface === "validator" && r.allowed);
  if (!approved) return { changeEdited: false, plantChanged: false };
  return {
    approved,
    // Recomputed from the stored input, so records hashed by an older rule still compare by meaning.
    changeEdited: changeHash(approved.change) !== currentChangeHash,
    plantChanged: approved.plantHash !== currentPlantHash,
  };
}

/**
 * Id of the record made when a panel first sees a version of the change. Two
 * panels opening at once (the context panel and the issue panel) see the same
 * version after the same latest record, so they write the same id and the
 * store keeps one record. The same version seen again after other records
 * (A → B → A) gets a new id.
 */
export function viewRecordId(issueKey: string, changeHash: string, latestId: string | undefined): string {
  return `${issueKey}:view:${changeHash.slice(0, 16)}:${hashOf(latestId ?? null).slice(0, 8)}`;
}

/**
 * Viewing the panel records a run only for a version of the change that has no
 * record yet (for example one written straight to the property over REST), so
 * an edit made outside the panel still lands in the history once.
 */
export function needsViewRecord(records: VerdictRecord[], currentChangeHash: string): boolean {
  if (records.length === 0) return currentChangeHash !== changeHash(null);
  return changeHash(newestFirst(records)[0]!.change) !== currentChangeHash;
}

export interface Notice {
  appearance: "error" | "warning";
  title: string;
  text: string;
}

/** "2026-12-03T11:00:00.000Z" → "2026-12-03 11:00 UTC". */
export function utc(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** What the panel says when the approved verdict no longer covers the item as it is now. */
export function approvalNotice(state: ApprovalState, now: Assessment): Notice | undefined {
  const ap = state.approved;
  if (!ap) return undefined;
  const when = `Approved ${utc(ap.at)} as ${ap.status}`;
  if (state.changeEdited) {
    return {
      appearance: "error",
      title: "Edited after approval",
      text: `${when}, but the change on this item was edited afterwards, so that approval no longer matches it. The change now checks as ${now.status}${now.allowed ? "" : " and would be refused"}. Reopen it and approve it again, so the check runs on this version.`,
    };
  }
  if (state.plantChanged) {
    return {
      appearance: "warning",
      title: "Plant data changed since approval",
      text: `${when} against different plant data. Against today's plant data the change checks as ${now.status}.`,
    };
  }
  return undefined;
}

function value(v: unknown): string {
  if (v !== null && typeof v === "object" && "value" in (v as object)) {
    const m = v as { value: unknown; unit?: unknown; source?: unknown };
    const src = typeof m.source === "string" && m.source !== "USER" ? ` (${m.source.toLowerCase()})` : "";
    return `${String(m.value)} ${String(m.unit ?? "")}`.trim() + src;
  }
  if (typeof v === "boolean") return v ? "yes" : "no";
  return JSON.stringify(v);
}

/**
 * The name a person saw for a change field: the form's label without its unit
 * ("Impeller diameter (mm)" → "Impeller diameter", the unit follows the value),
 * then the MOC package's plain name, then the key itself.
 */
let specLabels: Record<string, string> | undefined;
// Built on first use: proposal.ts imports registerCsv.ts, which imports this file, so the
// fields are not there yet while this module loads.
const SPEC_LABELS = (): Record<string, string> =>
  (specLabels ??= {
    ...FIELD_LABELS,
    ...Object.fromEntries(PROPOSAL_FIELDS.map((f) => [f.field, f.label.replace(/\s*\([^)]*\)$/, "")])),
    [BLOCKABLE_FIELD.field]: BLOCKABLE_FIELD.label,
    notes: "Description",
  });

/** The change in one line, in the form's words: "P-101 permanent: Impeller diameter 260 mm". */
export function describeChange(raw: unknown): string {
  if (raw === null || raw === undefined || typeof raw !== "object") return "no change recorded";
  const c = raw as { assetTag?: unknown; type?: unknown; expiry?: unknown; newSpec?: unknown };
  const head = `${String(c.assetTag ?? "?")} ${String(c.type ?? "permanent")}${typeof c.expiry === "string" ? ` until ${c.expiry}` : ""}`;
  const spec = c.newSpec && typeof c.newSpec === "object" ? Object.entries(c.newSpec as Record<string, unknown>) : [];
  return spec.length ? `${head}: ${spec.map(([k, v]) => `${Object.hasOwn(SPEC_LABELS(), k) ? SPEC_LABELS()[k] : k} ${value(v)}`).join(", ")}` : head;
}
