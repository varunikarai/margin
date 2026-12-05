/**
 * The import history of the equipment register: one record per import, who,
 * when, the plant hash before and after, and what changed by tag. The
 * register marker in Forge storage (plantSource.ts) keeps only the last
 * import; this keeps every one, so "who changed E-101, and when" has an
 * answer.
 *
 * Records are app properties in Jira (appStore.ts), the store verdict records
 * use: only the app can write one, no person can edit or delete it, and both
 * of the app's installations can read it. Key `margin.import.<time>.<id>`
 * sorts by time.
 */

import { randomUUID } from "node:crypto";
import { getJson, listKeys, putJson } from "./appStore.ts";
import type { RegisterDiff } from "./core/registerCsv.ts";

export const IMPORT_PREFIX = "margin.import.";

export interface ImportRecord {
  id: string;
  /** ISO instant the import started. */
  at: string;
  /** Atlassian account id of the admin who imported. */
  by?: string;
  outcome: "imported" | "failed";
  /** Why a failed import failed. */
  error?: string;
  /** hashOf the register before the import; absent when it could not be read. */
  oldHash?: string;
  /** Why the register before the import could not be read. */
  oldError?: string;
  /** hashOf the items the import wrote (or tried to write). */
  newHash: string;
  count: number;
  diff: RegisterDiff;
}

/** `2026-12-04T19:37:15.748Z` → `20261204193715748`: fixed width, so keys sort by time. */
function stamp(at: string): string {
  return new Date(at).toISOString().replace(/\D/g, "");
}

export function importKey(rec: Pick<ImportRecord, "at" | "id">): string {
  return `${IMPORT_PREFIX}${stamp(rec.at)}.${rec.id}`;
}

export async function appendImport(rec: Omit<ImportRecord, "id">): Promise<ImportRecord> {
  const full: ImportRecord = { id: randomUUID(), ...rec };
  await putJson(importKey(full), full);
  return full;
}

/** The newest imports, newest first. */
export async function listImports(limit = 5): Promise<ImportRecord[]> {
  const keys = (await listKeys(IMPORT_PREFIX)).sort().reverse().slice(0, limit);
  const recs = await Promise.all(keys.map((k) => getJson<ImportRecord>(k)));
  return recs.filter((r): r is ImportRecord => r !== undefined);
}
