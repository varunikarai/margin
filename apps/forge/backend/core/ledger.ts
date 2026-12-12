/**
 * The in-force ledger: which changes the joint check (B7) counts, kept by the
 * app itself instead of read back from Jira's statuses.
 *
 * Why: reading "in force" from status names missed changes three ways. An
 * extended temporary change goes back to Technical review with its hardware
 * still installed. A site whose existing "Approved" status sits in the Done
 * category, or is spelled differently, hid every approved change. And two
 * approvals at the same moment could not see each other, the search index
 * aside.
 *
 * Only the app writes the ledger (it is an app property), at three points:
 * - the Approve gate writes `pending` before it reads the others, so two
 *   approvals that overlap see each other and are checked together;
 * - an approval that goes through turns it `approved`; a refused one removes
 *   the pending entry;
 * - Close turns it `closed`. A closed temporary change is removed (its
 *   hardware is out). A closed permanent change keeps counting until the plant
 *   register is imported after it, since until then the register does not
 *   show it.
 *
 * An entry stops counting when its work item is deleted, or rejected before it
 * was ever implemented. Returned to draft it still counts, and so does an
 * implemented change whose extension is rejected: the hardware is in. The
 * decision "Close: temporary change removed" runs no check, so it is read from
 * the work item's status. A pending entry older than PENDING_TTL_MS was left by
 * a gate run that never finished, and is ignored.
 *
 * Pure: backend/ledger.ts does the reads and writes.
 */

import type { ApprovedChange } from "./together.ts";

export type LedgerState = "pending" | "approved" | "closed";

export interface LedgerEntry {
  issueKey: string;
  state: LedgerState;
  /** When the entry was last written. */
  at: string;
  /** The change as the gate checked it. */
  change: unknown;
  /** From the change's `type`: a temporary change leaves the ledger when it is closed. */
  permanent: boolean;
  /** The verdict record of the approval, once approved. */
  recordId?: string;
  /** When Close passed, for a closed permanent change. */
  closedAt?: string;
}

/** Longer than any gate run: a Forge function is stopped long before this. */
export const PENDING_TTL_MS = 5 * 60 * 1000;

/** A change is permanent unless it says it is temporary: a missing type counts for longer, never shorter. */
export function isPermanent(change: unknown): boolean {
  return !(typeof change === "object" && change !== null && (change as { type?: unknown }).type === "temporary");
}

export interface CountContext {
  /** The work item being checked: never counted against itself. */
  exceptKey: string;
  now: Date;
  /** When the plant register in use was last imported; undefined counts every closed permanent change. */
  registerAt?: string;
}

/** Why an entry does or does not count, for the logs and the tests. */
export function counts(e: LedgerEntry, ctx: CountContext): boolean {
  if (e.issueKey === ctx.exceptKey) return false;
  if (e.change === undefined || e.change === null) return false;
  if (e.state === "approved") return true;
  if (e.state === "pending") return ctx.now.getTime() - Date.parse(e.at) < PENDING_TTL_MS;
  // closed: only a permanent change, and only until the register catches up.
  if (!e.permanent) return false;
  if (!ctx.registerAt || !e.closedAt) return true;
  return Date.parse(ctx.registerAt) <= Date.parse(e.closedAt);
}

/** The ledger's changes that count, as the joint check reads them. */
export function countedFromLedger(entries: readonly LedgerEntry[], ctx: CountContext): ApprovedChange[] {
  return entries.filter((e) => counts(e, ctx)).map((e) => ({ id: e.issueKey, change: e.change }));
}

/**
 * The ledger's changes and the ones found by status (changes approved before
 * the ledger existed), one per work item. The ledger's copy wins: it is the
 * change as the gate approved it.
 */
export function mergeCounted(ledger: readonly ApprovedChange[], byStatus: readonly ApprovedChange[]): ApprovedChange[] {
  const seen = new Set(ledger.map((c) => c.id));
  return [...ledger, ...byStatus.filter((c) => !seen.has(c.id))];
}
