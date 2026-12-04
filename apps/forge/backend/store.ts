/**
 * Where verdict records live: the Forge Custom Entity Store (`@forge/kvs`).
 *
 * - entity `verdict`: one object per engine run, indexed by work item and time,
 *   so the history of one item lists newest first in one query;
 * - key `plant:<sha256>`: each distinct plant data set, stored once, which the
 *   records point at by hash.
 *
 * Only the app can write here: a person with edit rights on the work item
 * cannot rewrite its history (they could with an issue property).
 */

import { kvs, Sort } from "@forge/kvs";
import type { Equipment } from "@margin/engine";
import type { VerdictRecord } from "./core/history.ts";

const ENTITY = "verdict";
const BY_ISSUE = "by-issue";

/** The stored object: queryable attributes plus the full record. */
interface Stored {
  issueKey: string;
  at: string;
  status: string;
  surface: string;
  record: VerdictRecord;
}

export async function saveRecord(rec: VerdictRecord, plant: Equipment[]): Promise<void> {
  const plantKey = `plant:${rec.plantHash}`;
  if ((await kvs.get(plantKey)) === undefined) await kvs.set(plantKey, plant);
  await kvs.entity<Stored>(ENTITY).set(rec.id, {
    issueKey: rec.issueKey,
    at: rec.at,
    status: rec.status,
    surface: rec.surface,
    record: rec,
  });
}

/** The newest records for a work item, newest first. */
export async function listRecords(issueKey: string, limit = 50): Promise<VerdictRecord[]> {
  const page = await kvs
    .entity<Stored>(ENTITY)
    .query()
    .index(BY_ISSUE, { partition: [issueKey] })
    .sort(Sort.DESC)
    .limit(limit)
    .getMany();
  return page.results.map((r) => r.value.record);
}

export async function getRecord(id: string): Promise<VerdictRecord | undefined> {
  return (await kvs.entity<Stored>(ENTITY).get(id))?.record;
}

export async function getPlantSnapshot(hash: string): Promise<Equipment[] | undefined> {
  return kvs.get<Equipment[]>(`plant:${hash}`);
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
  await kvs.set(`package:${issueKey}`, ref);
}

export async function getPackageRef(issueKey: string): Promise<PackageRef | undefined> {
  return kvs.get<PackageRef>(`package:${issueKey}`);
}
