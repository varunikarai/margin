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
import { gunzipSync, gzipSync } from "node:zlib";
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

/**
 * The newest records for a work item, newest first.
 *
 * A stored run is never rewritten (its key carries its time and id, and only
 * the app writes it), and nothing writes the older Forge storage any more. So
 * this installation keeps a copy of both in Forge storage (see HistoryCache)
 * and reads from the shared store only the runs it has not seen. The key
 * listing is still read every time: it alone says which runs exist, so a run
 * the copy holds but the store no longer lists is left out, as before.
 */
export async function listRecords(issueKey: string, limit = 50, sw?: Stopwatch): Promise<VerdictRecord[]> {
  const time = <T>(label: string, p: Promise<T>) => (sw ? sw.time(label, p) : p);
  // The listing, the cached copy and (when the copy has none) the older storage, all at once.
  const cacheP = limit <= CACHE_LIMIT ? time("cache", readCache(issueKey)) : Promise.resolve(undefined);
  const legacyP = cacheP.then((c) =>
    c ? c.legacy.slice(0, limit) : time("legacy", legacyRecords(issueKey, limit <= CACHE_LIMIT ? CACHE_LIMIT : limit)),
  );
  // Awaited below; if the listing fails first, its failure must not be left unhandled.
  legacyP.catch(() => undefined);
  const [listed, cache] = await Promise.all([time("keys", listKeys(runPrefix(issueKey))), cacheP]);
  const sorted = listed.sort().reverse();
  const newest = sorted.slice(0, CACHE_LIMIT);
  const keys = sorted.slice(0, limit);
  const missing = keys.filter((k) => !cache?.runs[k]);
  const [fetched, legacyAll] = await Promise.all([
    time("records", Promise.all(missing.map((k) => getJson<VerdictRecord>(k)))),
    legacyP,
  ]);
  const got = new Map(missing.map((k, i) => [k, fetched[i]]));
  const shared = keys.map((k) => cache?.runs[k] ?? got.get(k));
  const legacy = legacyAll.slice(0, limit);
  const byId = new Map<string, VerdictRecord>();
  for (const r of [...shared, ...legacy]) if (r && !byId.has(r.id)) byId.set(r.id, r);
  const out = [...byId.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);

  if (limit <= CACHE_LIMIT && (!cache || fetched.some(Boolean))) {
    const runs: Record<string, VerdictRecord> = {};
    for (const k of newest) {
      const r = cache?.runs[k] ?? got.get(k);
      if (r) runs[k] = r;
    }
    await time("cache-write", writeCache(issueKey, { runs, legacy: legacyAll }));
  }
  return out;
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

// This installation's copy of a work item's history, in Forge storage.

/** How many of an item's newest runs the copy holds; every caller reads at most this many. */
const CACHE_LIMIT = 50;
const CACHE_PREFIX = "history-cache:";
/** Forge storage takes values up to 240 KiB; a copy bigger than this is not kept. */
const MAX_CACHE_BYTES = 200_000;
/** Bump when the shape changes, so an older copy is ignored rather than misread. */
const CACHE_VERSION = 1;

/**
 * Copies of runs already read from the shared store, by their key, and of the
 * item's runs in the older Forge storage (its newest CACHE_LIMIT). Both are
 * fixed once written, so a copy is never out of date, only short of runs
 * recorded since; those are read and added.
 */
interface HistoryCache {
  runs: Record<string, VerdictRecord>;
  legacy: VerdictRecord[];
}

async function readCache(issueKey: string): Promise<HistoryCache | undefined> {
  try {
    const stored = await kvs.get<{ v: number; z: string }>(`${CACHE_PREFIX}${issueKey}`);
    if (!stored || stored.v !== CACHE_VERSION || typeof stored.z !== "string") return undefined;
    return JSON.parse(gunzipSync(Buffer.from(stored.z, "base64")).toString("utf8")) as HistoryCache;
  } catch (err) {
    // Only slower: the history is read from the store as before.
    console.error(`history ${issueKey}: could not read the cached copy: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

async function writeCache(issueKey: string, cache: HistoryCache): Promise<void> {
  try {
    const z = gzipSync(JSON.stringify(cache)).toString("base64");
    if (z.length > MAX_CACHE_BYTES) return;
    await kvs.set(`${CACHE_PREFIX}${issueKey}`, { v: CACHE_VERSION, z });
  } catch (err) {
    console.error(`history ${issueKey}: could not keep a cached copy: ${err instanceof Error ? err.message : String(err)}`);
  }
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
