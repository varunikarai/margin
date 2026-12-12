/**
 * Backend for the Margin panel and the always-visible Margin context panel:
 * show the verdict and what to do next, record or edit the proposed change,
 * list the verdict history and replay any entry.
 */

import Resolver from "@forge/resolver";
import type { Equipment } from "@margin/engine";
import { approvedChanges } from "./approved.ts";
import { type Recorded, checkAndRecordRaw, together } from "./check.ts";
import { lastClockRun } from "./clock.ts";
import { overdueFlag } from "./core/clock.ts";
import { clockLine } from "./core/explorer.ts";
import { ChangeDataError, parseChange } from "./core/change.ts";
import {
  type VerdictRecord,
  approvalNotice,
  approvalState,
  changeHash,
  describeChange,
  hashOf,
  needsViewRecord,
  replay,
  viewRecordId,
} from "./core/history.ts";
import { type ProposalInput, buildChange, equipmentOptions, fieldsNotFor, overStored, proposalFromChange, temperatureOrderError } from "./core/proposal.ts";
import { checkRaw } from "./core/run.ts";
import type { ApprovedChange } from "./core/together.ts";
import { type PlantMap, plantMap } from "./core/plantMap.ts";
import { type Assessment, nextStep } from "./core/verdict.ts";
import { equipmentHistory } from "./graph.ts";
import { readChangeProperty, writeChangeProperty } from "./jira.ts";
import { writePackage } from "./package.ts";
import { getPlant } from "./plantSource.ts";
import { type PackageRef, getPackageRef, getPlantSnapshot, getRecord, listRecords } from "./store.ts";
import { type Stopwatch, stopwatch } from "./timing.ts";

const resolver = new Resolver();

interface Ctx {
  accountId?: string;
  cloudId?: string;
  extension?: { issue?: { key?: string; id?: string | number }; project?: { id?: string | number } };
}

function issueKey(context: unknown): string | undefined {
  return (context as Ctx).extension?.issue?.key;
}

function who(context: unknown) {
  const accountId = (context as Ctx).accountId;
  return accountId ? { accountId } : {};
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** One history line as the panel shows it. */
export function historyRow(r: VerdictRecord) {
  return {
    id: r.id,
    at: r.at,
    surface: r.surface,
    accountId: r.actor.accountId,
    transition: r.transition,
    status: r.status,
    allowed: r.allowed,
    headline: r.headline,
    change: describeChange(r.change),
    changeHash: r.changeHash.slice(0, 12),
    plantHash: r.plantHash.slice(0, 12),
    engineVersion: r.engineVersion,
    formulas: r.checks.map((c) => c.formulaVersion || c.checkId).join(", "),
    limits: r.limits,
    checks: r.checks.map((c) => ({ checkId: c.checkId, status: c.status, estimate: c.estimate, arithmetic: c.arithmetic })),
  };
}

/** Newest first, with the run just made on top even if the store's index has not caught up yet. */
function withNewest(records: VerdictRecord[], newest?: VerdictRecord): VerdictRecord[] {
  if (!newest || records.some((r) => r.id === newest.id)) return records;
  return [newest, ...records];
}

async function history(key: string, sw?: Stopwatch): Promise<{ records: VerdictRecord[]; historyError?: string }> {
  try {
    return { records: await listRecords(key, 50, sw) };
  } catch (err) {
    console.error(`history ${key}: could not list: ${message(err)}`);
    return { records: [], historyError: `The verdict history could not be read: ${message(err)}` };
  }
}

/** The plant map for the panel; a fault in drawing it only hides the map, never the verdict. */
function mapOf(a: Assessment, plant: Equipment[]): PlantMap | null {
  try {
    return plantMap(a, plant);
  } catch (err) {
    console.error(`plant map ${a.changeId}: ${message(err)}`);
    return null;
  }
}

/** The verdict, what to do next, the approval notice and the history, for a change as it is now. */
function view(raw: unknown, assessment: Assessment | null, records: VerdictRecord[], plant: Equipment[], extra: { historyError?: string; recordError?: string; approvedError?: string }) {
  const state = approvalState(records, changeHash(raw), hashOf(plant));
  const notice = assessment ? approvalNotice(state, assessment) : undefined;
  const warnings = [extra.historyError, extra.approvedError, extra.recordError && `This check could not be stored in the history: ${extra.recordError}`].filter(
    (w): w is string => Boolean(w),
  );
  return {
    assessment,
    map: assessment ? mapOf(assessment, plant) : null,
    next: assessment ? nextStep(assessment) : undefined,
    notice,
    approvedAt: state.approved?.at,
    history: records.map(historyRow),
    warnings,
  };
}

/** Each value in `parts` once all have settled; throws the first failure in the order given, not the order they failed. */
async function allInOrder<T extends readonly unknown[]>(parts: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const settled = await Promise.allSettled(parts);
  for (const s of settled) if (s.status === "rejected") throw s.reason;
  return settled.map((s) => (s as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

/**
 * Everything the panel needs in one call. The reads do not depend on each
 * other, so they run at the same time; only a record for a change seen for
 * the first time waits for them.
 */
export async function getPanel(key: string, context: unknown = {}) {
  const sw = stopwatch();
  const [plant, raw, h, mocPackage, clockRun, approved] = await allInOrder([
    sw.time("plant", getPlant()),
    sw.time("change", readChangeProperty(key, "user")),
    sw.time("history", history(key, sw)),
    sw.time("package", packageRef(key)),
    sw.time("clock", readClock(key)),
    sw.time("approved", approvedOrWhy(key)),
  ] as const);
  const equipment = equipmentOptions(plant);
  let records = h.records;
  let recordError: string | undefined;
  let assessment: Assessment | null = null;
  if (raw !== undefined) {
    // A version of the change with no record yet (for example written over REST) is recorded once.
    if (!h.historyError && needsViewRecord(records, changeHash(raw))) {
      const id = viewRecordId(key, changeHash(raw), records[0]?.id);
      const r: Recorded = await sw.time("record", checkAndRecordRaw(key, raw, { id, surface: "panel-view", who: who(context), records, approved: approved.changes, alone: Boolean(approved.error) }, plant));
      assessment = r.assessment;
      recordError = r.recordError;
      records = withNewest(records, r.recordError ? undefined : r.record);
    } else {
      const own = checkRaw(key, raw, plant);
      assessment = approved.error ? own : (await together(key, own, raw, plant, approved.changes)).assessment;
    }
  }
  const out = {
    equipment,
    proposal: raw === undefined ? null : proposalFromChange(raw),
    mocPackage,
    clock: flagFrom(key, clockRun, assessment),
    ...view(raw, assessment, records, plant, { historyError: h.historyError, recordError, approvedError: raw === undefined ? undefined : approved.error }),
  };
  console.log(`panel load ${key}: ${sw.line()}, ${records.length} records`);
  return out;
}

/** The project's approved changes, or why they could not be read: the panel then says its verdict covers this change alone. Approve reads them again and refuses if it cannot. */
async function approvedOrWhy(key: string): Promise<{ changes: ApprovedChange[]; error?: string }> {
  try {
    return { changes: await approvedChanges(key) };
  } catch (err) {
    console.error(`panel ${key}: could not read the approved changes: ${message(err)}`);
    return { changes: [], error: `The other approved changes could not be read, so this verdict covers this change alone: ${message(err)}` };
  }
}

/** The daily C4 clock's last run, or null when it cannot be read: that only hides the flag. */
async function readClock(key: string): Promise<{ run: Awaited<ReturnType<typeof lastClockRun>> } | null> {
  try {
    return { run: await lastClockRun() };
  } catch (err) {
    console.error(`panel ${key}: could not read the C4 clock: ${message(err)}`);
    return null;
  }
}

function flagFrom(key: string, read: Awaited<ReturnType<typeof readClock>>, now: Assessment | null) {
  if (!read) return null;
  try {
    const f = overdueFlag(read.run, key);
    return f ? { ...f, stillOverdue: clockLine(now)?.status === "BLOCK" } : null;
  } catch (err) {
    console.error(`panel ${key}: could not read the C4 clock: ${message(err)}`);
    return null;
  }
}

/**
 * Whether the daily C4 clock's last run flagged this item overdue, and whether
 * C4 computed now still says so (an end date extended since clears it at the
 * next run). An unreadable clock only hides the flag.
 */
export async function clockFlag(key: string, now: Assessment | null) {
  return flagFrom(key, await readClock(key), now);
}

/** Where the item's MOC package was last written, if it was. A store outage only hides the link. */
async function packageRef(key: string): Promise<PackageRef | null> {
  try {
    return (await getPackageRef(key)) ?? null;
  } catch (err) {
    console.error(`panel ${key}: could not read the package link: ${message(err)}`);
    return null;
  }
}

/** Validate a proposal, store it on the work item as the user, record and return the new verdict. */
export async function saveChange(key: string, proposal: ProposalInput, context: unknown = {}) {
  const plant = await getPlant();
  const item = plant.find((e) => e.tag === (typeof proposal.assetTag === "string" ? proposal.assetTag.trim() : ""));
  const wrong = item ? fieldsNotFor(proposal, item.kind) : [];
  if (item && wrong.length > 0) {
    return { error: `${wrong.join(", ")}: not a field of ${item.tag} (a ${item.kind}). Choose the equipment again and save.` };
  }
  let raw: Record<string, unknown>;
  // Read first, so values the person did not touch keep their stored unit and source.
  const stored = await readChangeProperty(key, "user");
  try {
    raw = overStored(buildChange(proposal), stored);
    parseChange(key, raw);
  } catch (err) {
    if (err instanceof ChangeDataError) return { error: message(err) };
    throw err;
  }
  const order = temperatureOrderError(raw, plant);
  if (order) return { error: order };
  const preview = checkRaw(key, raw, plant);
  // An impossible value (e.g. an impeller larger than the casing) is refused, not stored.
  if (preview.checks.length === 1 && preview.checks[0]!.checkId === "INPUT") {
    return { error: preview.checks[0]!.arithmetic[0] ?? preview.headline };
  }
  await writeChangeProperty(key, raw, "user");
  const r = await checkAndRecordRaw(key, raw, { surface: "panel-save", who: who(context) }, plant);
  const h = await history(key);
  return {
    proposal: proposalFromChange(raw),
    ...view(raw, r.assessment, withNewest(h.records, r.recordError ? undefined : r.record), plant, {
      historyError: h.historyError,
      recordError: r.recordError,
    }),
  };
}

/** Run the check again on the stored change and record it (the "Re-check" button). */
export async function recheck(key: string, context: unknown = {}) {
  const [raw, plant] = await allInOrder([readChangeProperty(key, "user"), getPlant()] as const);
  const r = await checkAndRecordRaw(key, raw, { surface: "panel-recheck", who: who(context) }, plant);
  const h = await history(key);
  return {
    proposal: raw === undefined ? null : proposalFromChange(raw),
    ...view(raw, raw === undefined ? null : r.assessment, withNewest(h.records, r.recordError ? undefined : r.record), plant, {
      historyError: h.historyError,
      recordError: r.recordError,
    }),
  };
}

/** Re-run the engine on one stored record and say whether it reproduces. */
export async function replayRecord(key: string, id: string) {
  const rec = await getRecord(id, key);
  if (!rec || rec.issueKey !== key) return { error: `No verdict record ${id} on ${key}.` };
  const snapshot = await getPlantSnapshot(rec.plantHash);
  if (!snapshot) return { error: `The plant data this verdict used (${rec.plantHash.slice(0, 12)}) is not in the store, so it cannot be replayed.` };
  return { id, at: rec.at, recorded: rec.status, ...replay(rec, snapshot, new Date(), await getPlant()) };
}

/** The glance when the check throws. The approve validator fails closed in the same case. */
export const GLANCE_FAILED = "Check could not run · approval refused";

/** Collapsed glance of the context panel: the verdict as a lozenge. Computes, never records. */
export async function glanceStatus(key: string) {
  // The history read does not depend on the change, so it starts at once; its failure only empties it.
  const pending = listRecords(key).catch(() => [] as VerdictRecord[]);
  const raw = await readChangeProperty(key, "app");
  if (raw === undefined) return { label: "No change recorded", type: "default" as const };
  const plant = await getPlant();
  const a = (await together(key, checkRaw(key, raw, plant), raw, plant)).assessment;
  const records = await pending;
  const state = approvalState(records, changeHash(raw), hashOf(plant));
  if (state.approved && state.changeEdited) return { label: "Edited after approval", type: "removed" as const };
  const type = { PASS: "success", NEEDS_MOC: "inprogress", NEEDS_DATA: "moved", BLOCK: "removed" }[a.status] as
    | "success"
    | "inprogress"
    | "moved"
    | "removed";
  return { label: `${a.status} · ${a.allowed ? "may be approved" : "approval refused"}`, type };
}

const NO_ITEM = { error: "This panel only works on a work item." };

function guard<T>(what: string, key: string, f: () => Promise<T>) {
  return f().catch((err: unknown) => {
    console.error(`panel ${what} ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `${what === "save" ? "The change could not be saved" : "The check could not run"}: ${message(err)}` };
  });
}

resolver.define("getPanel", async ({ context }) => {
  const key = issueKey(context);

  return key ? guard("load", key, () => getPanel(key, context)) : NO_ITEM;
});

resolver.define("saveChange", async ({ payload, context }) => {
  const key = issueKey(context);
  return key ? guard("save", key, () => saveChange(key, (payload as { proposal?: ProposalInput }).proposal ?? {}, context)) : NO_ITEM;
});

resolver.define("recheck", async ({ context }) => {
  const key = issueKey(context);
  return key ? guard("recheck", key, () => recheck(key, context)) : NO_ITEM;
});

resolver.define("replay", async ({ payload, context }) => {
  const key = issueKey(context);
  const id = (payload as { id?: unknown }).id;
  if (!key) return NO_ITEM;
  if (typeof id !== "string") return { error: "Which record? No id was given." };
  return guard("replay", key, () => replayRecord(key, id));
});

/** "Write MOC package": write or refresh the item's review record in Confluence, as the viewing user where Confluence allows. */
resolver.define("writePackage", async ({ context }) => {
  const key = issueKey(context);
  if (!key) return NO_ITEM;
  return writePackage(key, { who: who(context), cloudId: (context as Ctx).cloudId }).catch((err: unknown) => {
    console.error(`panel package ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The MOC package could not be written: ${message(err)}` };
  });
});

/** Equipment history from the Teamwork Graph, read as the viewing user. Loaded after the verdict so it never slows it. */
resolver.define("equipmentHistory", async ({ payload, context }) => {
  const c = context as Ctx;
  const key = issueKey(context);
  const issueId = c.extension?.issue?.id;
  if (!key || issueId === undefined || !c.cloudId) return NO_ITEM;
  const tag = (payload as { tag?: unknown }).tag;
  return equipmentHistory(
    { cloudId: c.cloudId, issueId: String(issueId), issueKey: key, projectId: c.extension?.project?.id?.toString() },
    typeof tag === "string" && tag.trim() ? tag.trim() : undefined,
  ).catch((err: unknown) => {
    console.error(`panel history ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The equipment history could not be read: ${message(err)}` };
  });
});

export const handler = resolver.getDefinitions();

/** dynamicProperties handler for the context panel's collapsed glance. */
export async function glance(payload: unknown) {
  const p = payload as { extension?: { issue?: { key?: string } }; context?: Ctx; issue?: { key?: string } };
  const key = p.extension?.issue?.key ?? p.context?.extension?.issue?.key ?? p.issue?.key;
  if (!key) {
    console.error(`glance: no work item in payload (keys: ${Object.keys(p ?? {}).join(", ")})`);
    return {};
  }
  try {
    const s = await glanceStatus(key);
    return { status: { type: "lozenge", value: { label: s.label, type: s.type } } };
  } catch (err) {
    console.error(`glance ${key}: ${message(err)}`);
    // Neutral, so it never reads as a verdict colour; the words say what the gate does.
    return { status: { type: "lozenge", value: { label: GLANCE_FAILED, type: "default" } } };
  }
}
