/**
 * Where verdict records live: the app's properties in Jira (see appStore.ts),
 * so the panel, the workflow gate, the Rovo actions and the MCP tools all
 * write and read one history, whichever of the app's installations runs them.
 *
 * - `margin.run.<work item>.<time>.<id>`: one property per engine run; the
 *   key sorts by time, so the history of one item is a key listing;
 * - `margin.plant.<sha256>`: each distinct plant data set, stored once, which
 *   the records point at by hash;
 * - `margin.package.<work item>`: where the item's MOC package page is.
 *
 * Only the app can write these: a person with edit rights on the work item
 * cannot rewrite its history (they could with an issue property).
 *
 * Runs recorded before this store existed stay in the Forge storage of the
 * installation that ran them (entity `verdict`, keys `plant:*` and
 * `package:*`). They are read alongside, never written again.
 */

import { kvs, Sort } from "@forge/kvs";
import type { Equipment } from "@margin/engine";
import { getJson, hasKey, listKeys, putJson } from "./appStore.ts";
import type { VerdictRecord } from "./core/history.ts";
import type { Stopwatch } from "./timing.ts";

const RUN = "margin.run.";
const PLANT = "margin.plant.";
const PACKAGE = "margin.package.";

/** `2026-12-04T19:37:15.748Z` → `20261204193715748`: fixed width, so keys sort by time. */
function stamp(at: string): string {
  return new Date(at).toISOString().replace(/\D/g, "");
}

export function runKey(rec: Pick<VerdictRecord, "issueKey" | "at" | "id">): string {
  return `${RUN}${rec.issueKey}.${stamp(rec.at)}.${rec.id}`;
}

function runPrefix(issueKey: string): string {
  return `${RUN}${issueKey}.`;
}

export async function saveRecord(rec: VerdictRecord, plant: Equipment[]): Promise<void> {
  const plantKey = `${PLANT}${rec.plantHash}`;
  if (!(await hasKey(plantKey))) await putJson(plantKey, plant);
  await putJson(runKey(rec), rec);
}

/** The newest records for a work item, newest first. */
export async function listRecords(issueKey: string, limit = 50, sw?: Stopwatch): Promise<VerdictRecord[]> {
  const time = <T>(label: string, p: Promise<T>) => (sw ? sw.time(label, p) : p);
  const keys = (await time("keys", listKeys(runPrefix(issueKey)))).sort().reverse().slice(0, limit);
  const [shared, legacy] = await Promise.all([
    time("records", Promise.all(keys.map((k) => getJson<VerdictRecord>(k)))),
    time("legacy", legacyRecords(issueKey, limit)),
  ]);
  const byId = new Map<string, VerdictRecord>();
  for (const r of [...shared, ...legacy]) if (r && !byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

/** One record by id; give the work item to look only among its runs. */
export async function getRecord(id: string, issueKey?: string): Promise<VerdictRecord | undefined> {
  const key = (await listKeys(issueKey ? runPrefix(issueKey) : RUN)).find((k) => k.endsWith(`.${id}`));
  if (key) return getJson<VerdictRecord>(key);
  return (await kvs.entity<LegacyStored>(LEGACY_ENTITY).get(id))?.record;
}

export async function getPlantSnapshot(hash: string): Promise<Equipment[] | undefined> {
  return (await getJson<Equipment[]>(`${PLANT}${hash}`)) ?? (await kvs.get<Equipment[]>(`plant:${hash}`));
}

/** Where a work item's MOC package lives, so the panel can link it before anyone writes it again. */
export interface PackageRef {
  url: string;
  title: string;
  pageId: string;
  /** ISO instant it was last written. */
  at: string;
  wroteAs: "user" | "app";
  verdict: string;
  recordId: string;
  /** Confluence version of the page after this write. */
  version?: number;
  /** What went wrong around the write (history, graph, link), kept so the panel can show it after a reload. */
  warnings?: string[];
}

export async function savePackageRef(issueKey: string, ref: PackageRef): Promise<void> {
  await putJson(`${PACKAGE}${issueKey}`, ref);
}

export async function getPackageRef(issueKey: string): Promise<PackageRef | undefined> {
  return (await getJson<PackageRef>(`${PACKAGE}${issueKey}`)) ?? (await kvs.get<PackageRef>(`package:${issueKey}`));
}

// Runs recorded in Forge storage before the shared store: read only.

const LEGACY_ENTITY = "verdict";

interface LegacyStored {
  record: VerdictRecord;
}

async function legacyRecords(issueKey: string, limit: number): Promise<VerdictRecord[]> {
  const page = await kvs
    .entity<LegacyStored>(LEGACY_ENTITY)
    .query()
    .index("by-issue", { partition: [issueKey] })
    .sort(Sort.DESC)
    .limit(limit)
    .getMany();
  return page.results.map((r) => r.value.record);
}
