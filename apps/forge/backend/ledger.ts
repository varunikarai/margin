/**
 * Reads and writes of the in-force ledger (rules: core/ledger.ts). One app
 * property per work item, `margin.inforce.<KEY>`, written only by the app.
 * Every read failure throws, so the Approve gate refuses rather than count
 * fewer changes than are in force.
 */

import { route } from "@forge/api";
import { deleteKey, getJson, listKeys, putJson } from "./appStore.ts";
import { type LedgerEntry, countedFromLedger, isPermanent } from "./core/ledger.ts";
import type { ApprovedChange } from "./core/together.ts";
import { JiraError, jiraJson } from "./jira.ts";
import { inBatches } from "./project.ts";
import { registerState } from "./plantSource.ts";

export const LEDGER = "margin.inforce.";

/** The workflow's status for a change that will not go ahead. Matched without case: a miss keeps the entry counting. */
const REJECTED = "rejected";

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

/** Rejected, or no longer there: its entry stops counting. Any other answer from Jira throws. */
async function gone(issueKey: string): Promise<boolean> {
  try {
    const { body } = await jiraJson<{ fields?: { status?: { name?: string } } }>(route`/rest/api/3/issue/${issueKey}?fields=status`);
    return (body?.fields?.status?.name ?? "").trim().toLowerCase() === REJECTED;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return true;
    throw e;
  }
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
  const flags = await inBatches(others, async (e) => ((await gone(e.issueKey)) ? e.issueKey : undefined));
  const registerAt = register?.status === "ready" ? register.at : undefined;
  return countedFromLedger(entries, {
    exceptKey: issueKey,
    now,
    gone: new Set(flags.filter((k): k is string => k !== undefined)),
    ...(registerAt ? { registerAt } : {}),
  });
}
