/**
 * The Plant Explorer's rows, as pure functions: one work item of the MOC
 * project, the change stored on it, the verdict computed now and its approval
 * state become one row of the page. No Forge APIs, so all of it is unit tested.
 *
 * The verdict comes from the caller (checkRaw on getPlant()). Nothing here
 * records it: the Explorer only reads.
 */

import type { ApprovalState } from "./history.ts";
import type { Assessment } from "./verdict.ts";

export type Filter = "all" | "open" | "refused" | "overdue";
export const FILTERS: readonly Filter[] = ["all", "open", "refused", "overdue"];

/** A work item as the project search returns it. */
export interface ExplorerIssue {
  key: string;
  summary: string;
  /** Jira status name, e.g. "Hazard review". */
  statusName: string;
  /** Jira status category key: "new", "indeterminate" or "done". */
  statusCategory: string;
}

/**
 * Where the approval stands, from the verdict history:
 * - approved: the approval gate let this version of the change through;
 * - edited: it was approved, then the change was edited, so the approval no longer covers it;
 * - plant-changed: this version was approved, but against plant data that has changed since
 *   (a register import or an edit), so the verdict shown now is not the one approved;
 * - not-approved: no approval on record;
 * - unknown: the history could not be read.
 */
export type Approval = "approved" | "edited" | "plant-changed" | "not-approved" | "unknown";

export interface ExplorerRow {
  key: string;
  summary: string;
  /** Path of the work item on the site. */
  url: string;
  status: string;
  /** The item is not in a done status. */
  open: boolean;
  /** Equipment tag, or null when no change (or no tag) is recorded. */
  tag: string | null;
  /** Null when no change is recorded, or its type is not one the app knows. */
  changeType: "permanent" | "temporary" | null;
  /** Approved end of a temporary change, as recorded. */
  expiry: string | null;
  /** The verdict computed now; null when no change is recorded. */
  verdict: { status: Assessment["status"]; allowed: boolean; headline: string } | null;
  approval: Approval;
  approvedAt?: string;
  /** A change is recorded and the approval gate refuses it now (BLOCK or NEEDS_DATA). */
  refused: boolean;
  /** Open temporary change past its approved end (C4 BLOCK). */
  overdue: boolean;
  /** C4's own arithmetic line for a temporary change, e.g. "... 3 days overdue." */
  clock?: string;
  /** The daily C4 clock's last run flagged this item overdue (see core/clock.ts). */
  flagged?: { at: string; line: string };
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** "permanent" when the type is left out, as parseChange reads it. */
export function changeTypeOf(raw: unknown): ExplorerRow["changeType"] {
  if (!isObject(raw)) return null;
  const t = raw["type"] ?? "permanent";
  return t === "permanent" || t === "temporary" ? t : null;
}

export function approvalOf(state: ApprovalState | undefined): { approval: Approval; approvedAt?: string } {
  if (!state) return { approval: "unknown" };
  if (!state.approved) return { approval: "not-approved" };
  const approval = state.changeEdited ? "edited" : state.plantChanged ? "plant-changed" : "approved";
  return { approval, approvedAt: state.approved.at };
}

/** C4's line in a verdict, if C4 ran (it runs on temporary changes only). */
export function clockLine(a: Assessment | null): Assessment["checks"][number] | undefined {
  return a?.checks.find((c) => c.checkId === "C4");
}

/**
 * One row. `raw` is the `margin.change` property (undefined when the item has
 * none), `assessment` the verdict computed on it now (null when there is no
 * change), `approval` the state from its history (undefined when the history
 * could not be read), `flagged` what the daily clock said, if it flagged it.
 * "overdue" is always C4 computed now: a flag from this morning does not keep
 * an item overdue after its end date was extended.
 */
export function explorerRow(
  issue: ExplorerIssue,
  raw: unknown,
  assessment: Assessment | null,
  approval: ApprovalState | undefined,
  flagged?: { at: string; line: string },
): ExplorerRow {
  const changeType = changeTypeOf(raw);
  const tag = isObject(raw) && typeof raw["assetTag"] === "string" && raw["assetTag"].trim() ? raw["assetTag"].trim() : null;
  const expiry = isObject(raw) && typeof raw["expiry"] === "string" ? raw["expiry"] : null;
  const open = issue.statusCategory !== "done";
  const c4 = clockLine(assessment);
  return {
    key: issue.key,
    summary: issue.summary,
    url: `/browse/${issue.key}`,
    status: issue.statusName,
    open,
    tag,
    changeType,
    expiry,
    verdict: assessment ? { status: assessment.status, allowed: assessment.allowed, headline: assessment.headline } : null,
    ...approvalOf(approval),
    refused: assessment !== null && !assessment.allowed,
    overdue: open && changeType === "temporary" && c4?.status === "BLOCK",
    ...(c4?.arithmetic[0] ? { clock: c4.arithmetic[0] } : {}),
    ...(flagged ? { flagged } : {}),
  };
}

export function matches(row: ExplorerRow, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "open":
      return row.open;
    case "refused":
      return row.refused;
    case "overdue":
      return row.overdue;
  }
}

export function countRows(rows: ExplorerRow[]): Record<Filter, number> {
  return Object.fromEntries(FILTERS.map((f) => [f, rows.filter((r) => matches(r, f)).length])) as Record<Filter, number>;
}
