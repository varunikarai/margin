/**
 * The Plant Explorer's rows, as pure functions: one work item of the MOC
 * project, the change stored on it, the verdict computed now and its approval
 * state become one row of the page. No Forge APIs, so all of it is unit tested.
 *
 * The verdict comes from the caller (checkRaw on getPlant()). Nothing here
 * records it: the Explorer only reads.
 */

import { type GoverningLimit, governingLimit } from "./governing.ts";
import type { ApprovalState } from "./history.ts";
import { MOC_STATUSES } from "./mocWorkflow.ts";
import type { PlantMap } from "./plantMap.ts";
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
  /**
   * An approval is on record but the item is back before approval in the workflow (Return to
   * draft, or Extend: new review), so the Jira status no longer says Approved. The page says so
   * beside the approval instead of showing a green Approved next to "Draft".
   */
  movedBack?: boolean;
  /** A change is recorded and the approval gate refuses it now (BLOCK or NEEDS_DATA). */
  refused: boolean;
  /** Open temporary change past its approved end (C4 BLOCK). */
  overdue: boolean;
  /** C4's own arithmetic line for a temporary change, e.g. "... 3 days overdue." */
  clock?: string;
  /** The daily C4 clock's last run flagged this item overdue (see core/clock.ts). */
  flagged?: { at: string; line: string };
  /** The limit the verdict is read by, for the row's bar; null when it compared nothing with a limit. */
  governing: GoverningLimit | null;
  /** The pressure path, the same map the panel draws for this change; null when there is none to draw. */
  map: PlantMap | null;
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

/** The Margin MOC workflow's statuses before Approved: an approved item found in one was sent back. */
const BEFORE_APPROVAL: ReadonlySet<string> = new Set(
  MOC_STATUSES.filter((s) => s.key === "draft" || s.key === "technical" || s.key === "hazard").map((s) => s.name),
);

/** Approved on record, but the item now sits before approval (a to-do status, or one of the review statuses). */
export function movedBack(issue: ExplorerIssue, approvedAt: string | undefined): boolean {
  return approvedAt !== undefined && (issue.statusCategory === "new" || BEFORE_APPROVAL.has(issue.statusName));
}

/** C4's line in a verdict, if C4 ran (it runs on temporary changes only). */
export function clockLine(a: Assessment | null): Assessment["checks"][number] | undefined {
  return a?.checks.find((c) => c.checkId === "C4");
}

/**
 * One row. `raw` is the `margin.change` property (undefined when the item has
 * none), `assessment` the verdict computed on it now (null when there is no
 * change), `approval` the state from its history (undefined when the history
 * could not be read), `flagged` what the daily clock said, if it flagged it,
 * `map` the plant map drawn from the same assessment.
 * "overdue" is always C4 computed now: a flag from this morning does not keep
 * an item overdue after its end date was extended.
 */
export function explorerRow(
  issue: ExplorerIssue,
  raw: unknown,
  assessment: Assessment | null,
  approval: ApprovalState | undefined,
  flagged?: { at: string; line: string },
  map: PlantMap | null = null,
): ExplorerRow {
  const changeType = changeTypeOf(raw);
  const tag = isObject(raw) && typeof raw["assetTag"] === "string" && raw["assetTag"].trim() ? raw["assetTag"].trim() : null;
  const expiry = isObject(raw) && typeof raw["expiry"] === "string" ? raw["expiry"] : null;
  const open = issue.statusCategory !== "done";
  const c4 = clockLine(assessment);
  const approvalPart = approvalOf(approval);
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
    ...approvalPart,
    ...(movedBack(issue, approvalPart.approvedAt) ? { movedBack: true } : {}),
    refused: assessment !== null && !assessment.allowed,
    overdue: open && changeType === "temporary" && c4?.status === "BLOCK",
    ...(c4?.arithmetic[0] ? { clock: c4.arithmetic[0] } : {}),
    ...(flagged ? { flagged } : {}),
    governing: assessment ? governingLimit(assessment) : null,
    map,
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

/** Worst verdict first, as the approval gate ranks them. */
const VERDICT_RANK: Readonly<Record<string, number>> = { BLOCK: 0, NEEDS_DATA: 1, NEEDS_MOC: 2, PASS: 3 };

function keyNumber(key: string): number {
  const n = /-(\d+)$/.exec(key)?.[1];
  return n === undefined ? Number.MAX_SAFE_INTEGER : Number(n);
}

/**
 * The page's order: open changes first, then closed ones, then the items with no change recorded.
 * The changes go worst verdict first (BLOCK, NEEDS_DATA, NEEDS_MOC, PASS) inside their group, and
 * every group by work item number. A closed change waits for no approval, so a closed BLOCK must not
 * top a page whose headline counts the open ones. Found on dev 2026-12-09: in search order the table
 * opened on three incidents with no change, and the changes a reader came for started on row 4.
 */
export function sortRows(rows: readonly ExplorerRow[]): ExplorerRow[] {
  const group = (r: ExplorerRow) => (r.verdict ? (r.open ? 0 : 1) : 2);
  const rank = (r: ExplorerRow) => (r.verdict ? (VERDICT_RANK[r.verdict.status] ?? 4) : 0);
  return [...rows].sort((a, b) => group(a) - group(b) || rank(a) - rank(b) || keyNumber(a.key) - keyNumber(b.key) || a.key.localeCompare(b.key));
}
