/**
 * Writes the latest verdict to the issue property `margin`, which Jira indexes
 * for JQL (core/search.ts has the shape, manifest.yml the indexed paths).
 *
 * Called wherever a verdict is stored or flagged: every recorded run (the
 * workflow validators, the panel's save, re-check and first view, the Rovo
 * actions and MCP tools, the MOC package; all through check.ts) and the daily
 * C4 clock (clock.ts). Always written as the app, so the person running the
 * check needs no edit right on the item for the search to stay current.
 *
 * A failed write never changes an outcome: the verdict, the gate and the
 * history stand without it. It is logged and handed back so the caller can
 * show it.
 */

import { route } from "@forge/api";
import type { Equipment } from "@margin/engine";
import { type ApprovalState, type VerdictRecord, approvalState, changeHash, hashOf } from "./core/history.ts";
import { SEARCH_PROPERTY, type SearchSource, type SearchVerdict, searchVerdict } from "./core/search.ts";
import type { Assessment } from "./core/verdict.ts";
import { jiraJson } from "./jira.ts";
import { listRecords } from "./store.ts";

export { SEARCH_PROPERTY };

export async function writeSearchProperty(issueKey: string, value: SearchVerdict): Promise<void> {
  await jiraJson(route`/rest/api/3/issue/${issueKey}/properties/${SEARCH_PROPERTY}`, { method: "PUT", body: value });
}

/**
 * Start reading the item's history for the approval state, so it can run
 * beside other work. Never rejects: undefined when the history cannot be read,
 * and the verdict is then still copied, with the approval marked unknown.
 */
export function historyForIndex(issueKey: string, records?: VerdictRecord[]): Promise<VerdictRecord[] | undefined> {
  if (records) return Promise.resolve(records);
  return listRecords(issueKey).catch((err: unknown) => {
    console.error(`search ${issueKey}: the history could not be read, so the approval is written as unknown: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  });
}

/** The approval state with `newest` (a run just recorded) counted in; undefined when the history is unknown. */
function stateWith(listed: VerdictRecord[] | undefined, raw: unknown, plant: Equipment[], newest?: VerdictRecord): ApprovalState | undefined {
  if (!listed) return undefined;
  const all = newest && !listed.some((r) => r.id === newest.id) ? [newest, ...listed] : listed;
  return approvalState(all, changeHash(raw), hashOf(plant));
}

export interface IndexInput {
  issueKey: string;
  raw: unknown;
  plant: Equipment[];
  assessment: Assessment;
  source: SearchSource;
  /** The run just recorded, when there is one: it counts toward the approval state and is named in the property. */
  record?: VerdictRecord;
  /** The item's history, newest first, from historyForIndex; read here when not given. */
  history?: Promise<VerdictRecord[] | undefined>;
}

/** Write the search property for one engine run. Returns why it failed, or undefined when written. */
export async function indexVerdict(i: IndexInput): Promise<string | undefined> {
  try {
    const approval = stateWith(await (i.history ?? historyForIndex(i.issueKey)), i.raw, i.plant, i.record);
    const value = searchVerdict({ assessment: i.assessment, raw: i.raw, approval, source: i.source, recordId: i.record?.id });
    await writeSearchProperty(i.issueKey, value);
    return undefined;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    console.error(`search ${i.issueKey}: could not write the ${SEARCH_PROPERTY} property (${i.source}): ${why}`);
    return why;
  }
}
