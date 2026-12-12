/**
 * Reads and writes of the in-force ledger (rules: core/ledger.ts). One app
 * property per work item, `margin.inforce.<KEY>`, written only by the app.
 * Every read failure throws, so the Approve gate refuses rather than count
 * fewer changes than are in force.
 */

import { route } from "@forge/api";
import { deleteKey, getJson, listKeys, putJson } from "./appStore.ts";
import { type LedgerEntry, countedFromLedger, isPermanent } from "./core/ledger.ts";
import { MOC_STATUSES } from "./core/mocWorkflow.ts";
import type { ApprovedChange } from "./core/together.ts";
import { JiraError, jiraJson } from "./jira.ts";
import { inBatches } from "./project.ts";
import { registerState } from "./plantSource.ts";

export const LEDGER = "margin.inforce.";

/** Statuses are matched without case: a site may spell them its own way, and a miss keeps the entry counting. */
const named = (status: string) => status.trim().toLowerCase();
const statusOf = (key: string) => named(MOC_STATUSES.find((s) => s.key === key)!.name);
const REJECTED = statusOf("rejected");
const IMPLEMENTED = statusOf("implemented");
const CLOSED = statusOf("closed");

const keyOf = (issueKey: string) => `${LEDGER}${issueKey}`;

/** Before the gate reads the others: this change, so an approval running at the same moment counts it. */
export async function markPending(issueKey: string, change: unknown, now = new Date()): Promise<void> {
  const prev = await getJson<LedgerEntry>(keyOf(issueKey));
  // An extended change keeps its approved entry while it is checked again: it is still installed.
  if (prev?.state === "approved") return;
  await putJson(keyOf(issueKey), { issueKey, state: "pending", at: now.toISOString(), change, permanent: isPermanent(change) } satisfies LedgerEntry);
}

/** After the gate let the change through and its record was stored. */
export async function markApproved(issueKey: string, change: unknown, recordId: string, now = new Date()): Promise<void> {
  await putJson(keyOf(issueKey), { issueKey, state: "approved", at: now.toISOString(), change, permanent: isPermanent(change), recordId } satisfies LedgerEntry);
}

/** After the gate refused: a pending entry goes, an approved one (an extended change) stays. */
export async function clearPending(issueKey: string): Promise<void> {
  const prev = await getJson<LedgerEntry>(keyOf(issueKey));
  if (prev?.state === "pending") await deleteKey(keyOf(issueKey));
}

/** After Close passed: a temporary change leaves the ledger, a permanent one waits for the register. */
export async function markClosed(issueKey: string, now = new Date()): Promise<void> {
  const prev = await getJson<LedgerEntry>(keyOf(issueKey));
  if (!prev) return;
  if (!prev.permanent) {
    await deleteKey(keyOf(issueKey));
    return;
  }
  await putJson(keyOf(issueKey), { ...prev, state: "closed", at: now.toISOString(), closedAt: now.toISOString() } satisfies LedgerEntry);
}

interface Changelog {
  values?: { created?: string; items?: { field?: string; toString?: unknown }[] }[];
  isLast?: boolean;
}

/** When the work item last moved into each status, by name without case, from Jira's changelog. */
async function movedInto(issueKey: string): Promise<Map<string, string>> {
  const at = new Map<string, string>();
  for (let startAt = 0; ; ) {
    const { body } = await jiraJson<Changelog>(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${startAt}&maxResults=100`);
    const values = body?.values ?? [];
    for (const v of values) {
      for (const i of v.items ?? []) if (i.field === "status" && typeof i.toString === "string") at.set(named(i.toString), v.created ?? "");
    }
    if (body?.isLast !== false || values.length === 0) return at;
    startAt += values.length;
  }
}

/**
 * The entry as its work item stands now, or undefined when it no longer counts.
 * Two ways out of the plant run no Margin check, so the status says them:
 * - Rejected: the change will not go ahead. One that was implemented and then
 *   rejected (an extension turned down) still has its hardware in, so it counts.
 * - Closed from Implemented (PSSR) through "Close: temporary change removed".
 *   A site may name its approved status "Closed", so only a change that was
 *   implemented first is read this way.
 * Any answer from Jira but "no such work item" throws.
 */
async function asItStands(e: LedgerEntry): Promise<LedgerEntry | undefined> {
  let status: string;
  try {
    const { body } = await jiraJson<{ fields?: { status?: { name?: string } } }>(route`/rest/api/3/issue/${e.issueKey}?fields=status`);
    status = named(body?.fields?.status?.name ?? "");
  } catch (err) {
    if (err instanceof JiraError && err.status === 404) return undefined;
    throw err;
  }
  if (status === REJECTED) return (await movedInto(e.issueKey)).has(IMPLEMENTED) ? e : undefined;
  if (status === CLOSED && e.state === "approved") {
    const moved = await movedInto(e.issueKey);
    if (!moved.has(IMPLEMENTED)) return e;
    const closedAt = moved.get(CLOSED);
    return { ...e, state: "closed", ...(closedAt ? { closedAt } : {}) };
  }
  return e;
}

/** The project's ledger entries, as stored. */
export async function ledgerEntries(project: string): Promise<LedgerEntry[]> {
  const keys = await listKeys(`${LEDGER}${project}-`);
  const entries = await inBatches(keys, (k) => getJson<LedgerEntry>(k));
  return entries.filter((e): e is LedgerEntry => e !== undefined);
}

/** The changes the ledger counts for a check of `issueKey`. */
export async function ledgerChanges(issueKey: string, now = new Date()): Promise<ApprovedChange[]> {
  const project = issueKey.slice(0, issueKey.lastIndexOf("-"));
  const [entries, register] = await Promise.all([ledgerEntries(project), registerState()]);
  const others = entries.filter((e) => e.issueKey !== issueKey);
  const standing = await inBatches(others, asItStands);
  const registerAt = register?.status === "ready" ? register.at : undefined;
  return countedFromLedger(standing.filter((e): e is LedgerEntry => e !== undefined), {
    exceptKey: issueKey,
    now,
    ...(registerAt ? { registerAt } : {}),
  });
}
