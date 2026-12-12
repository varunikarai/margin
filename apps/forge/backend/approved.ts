/**
 * The other changes in force on a project, for the joint check (core/together.ts).
 * Two sources, one per work item: the app's in-force ledger (core/ledger.ts),
 * which the Approve gate and Close write and which does not depend on status
 * names, the search index or timing; and, for changes approved before the
 * ledger existed, the open items in Approved or Implemented (PSSR), matched
 * without case. Read as the app, so the gate counts every one, whoever makes
 * the transition.
 */

import { approvalState } from "./core/history.ts";
import { MOC_STATUSES } from "./core/mocWorkflow.ts";
import type { ApprovedChange } from "./core/together.ts";
import { mergeCounted } from "./core/ledger.ts";
import { ledgerChanges } from "./ledger.ts";
import { type ProjectItem, inBatches, projectItems } from "./project.ts";
import { listRecords } from "./store.ts";

const IN_FORCE: ReadonlySet<string> = new Set(
  MOC_STATUSES.filter((s) => s.key === "approved" || s.key === "implemented").map((s) => s.name.trim().toLowerCase()),
);

/** Approved and not yet closed, by the status the MOC workflow gives it; a site's own spelling of it counts too. */
export function inForce(statusName: string): boolean {
  return IN_FORCE.has(statusName.trim().toLowerCase());
}

/** Of a project's items, the ones in force, without the item being checked. */
export function approvedOf(items: readonly ProjectItem[], exceptKey: string): ApprovedChange[] {
  return items.filter((i) => i.issue.key !== exceptKey && i.raw !== undefined && inForce(i.issue.statusName)).map((i) => ({ id: i.issue.key, change: i.raw }));
}

/**
 * `asApproved` is for the gate: each change is taken from the approval record,
 * which only the app can write, so editing an approved item afterwards does not
 * hide it from the next approval. Elsewhere the change is read as it is now.
 *
 * Throws when Jira cannot answer, or when the project holds more open items than one check can read: the gate then refuses.
 */
export async function approvedChanges(issueKey: string, asApproved = false): Promise<ApprovedChange[]> {
  const project = issueKey.slice(0, issueKey.lastIndexOf("-"));
  const { items, truncated } = await projectItems(project, { as: "app", openOnly: true, max: 1000 });
  if (truncated) throw new Error(`${project} has more than 1000 open work items, so the approved ones could not all be read`);
  const ledger = await ledgerChanges(issueKey);
  if (!asApproved) return mergeCounted(ledger, approvedOf(items, issueKey));
  const inLedger = new Set(ledger.map((c) => c.id));
  const others = items.filter((i) => i.issue.key !== issueKey && !inLedger.has(i.issue.key) && inForce(i.issue.statusName));
  const all = await inBatches(others, async (i) => {
    const { approved } = approvalState(await listRecords(i.issue.key), "", "");
    return { id: i.issue.key, change: approved ? approved.change : i.raw };
  });
  return mergeCounted(ledger, all.filter((c) => c.change !== undefined && c.change !== null));
}
