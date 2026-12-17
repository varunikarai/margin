/**
 * What the plant explorer says about its rows, as pure functions: the headline, the filters, the
 * words for an approval and for a kind of change. Every number is a count of the rows or a field
 * the resolver returned; nothing here works out an engineering value.
 */
import { type Status, STATUS, approvalText, utc } from "../../../src/frontend/look";
import { STATUS_WORD } from "../parts/StatusMark";
import type { Approval, ExplorerFilter, ExplorerRow } from "../types";

export const FILTER_LABEL: Record<ExplorerFilter, string> = {
  all: "All",
  open: "Open",
  refused: "Approval refused",
  overdue: "Overdue temporary",
};
export const FILTERS = Object.keys(FILTER_LABEL) as ExplorerFilter[];

export const EMPTY: Record<ExplorerFilter, { header: string; description: string }> = {
  all: { header: "Nothing to show", description: "No work item matches." },
  open: { header: "No open work items", description: "Every work item in the project is closed. Choose All to see them." },
  refused: {
    header: "No change is refused approval",
    description: `Every recorded change checks as "${STATUS_WORD.PASS}" or "${STATUS_WORD.NEEDS_MOC}" against the plant data on record now.`,
  },
  overdue: {
    header: "Nothing overdue",
    description: "No open temporary change is past its approved end. The daily C4 clock checks again every day.",
  },
};

export const matches = (r: ExplorerRow, f: ExplorerFilter) =>
  f === "all" ? true : f === "open" ? r.open : f === "refused" ? r.refused : r.overdue;

const s = (n: number) => (n === 1 ? "" : "s");

/**
 * The page's one sentence. It counts open work items only: a closed change is not waiting for an
 * approval. The "Approval refused" filter counts closed ones too, so `note` says how many were left out.
 */
export function headline(rows: readonly ExplorerRow[]): { text: string; note?: string } {
  const open = rows.filter((r) => r.open && r.verdict);
  const refused = open.filter((r) => r.refused).length;
  const closed = rows.filter((r) => !r.open && r.refused).length;
  const text =
    open.length === 0
      ? "No open change to check"
      : refused === 0
        ? "No open change is refused approval today"
        : `${refused} change${s(refused)} cannot be approved today`;
  return closed > 0 ? { text, note: `${closed} closed change${s(closed)} would be refused too, and ${closed === 1 ? "is" : "are"} not in this count.` } : { text };
}

export const clockText = (clock: { at: string; checked: number; overdue: number } | null) =>
  clock
    ? `Daily C4 clock: last run ${utc(clock.at)}, ${clock.checked} open temporary change${s(clock.checked)} checked, ${clock.overdue} overdue.`
    : "Daily C4 clock: no run yet. It runs once a day after the app is deployed.";

/** The two statuses the approval gate refuses. */
const REFUSES: Record<Status, boolean> = { BLOCK: true, NEEDS_DATA: true, NEEDS_MOC: false, PASS: false };

/** "cannot be confirmed with the data on record: approval refused" */
export const statusMeaning = (status: Status) => `${STATUS[status].meaning}: ${approvalText(!REFUSES[status])}`;

/** The kind of change: "Permanent", "Temporary, until 2026-12-01", "Temporary, no end date" or that it could not be read. */
export const typeText = (r: ExplorerRow) =>
  r.changeType === "temporary" ? (r.expiry?.trim() ? `Temporary, until ${r.expiry}` : "Temporary, no end date") : r.changeType === "permanent" ? "Permanent" : "Not readable";

const APPROVAL: Record<Approval, string> = {
  approved: "Approved",
  edited: "Edited after approval",
  "plant-changed": "Approved on older plant data",
  "not-approved": "Not approved",
  unknown: "History unreadable",
};

export interface ApprovalView {
  text: string;
  /** holds: the approval covers this change. stale: there was one, but it does not (or it could not be read). none: there is none. */
  tone: "holds" | "stale" | "none";
  detail?: string;
}

/** The approval in words. Only an approval that still covers the change, on an item still past it, reads "Approved". */
export function approvalView(r: ExplorerRow): ApprovalView {
  const back = r.movedBack === true;
  const holds = r.approval === "approved" && !back && !r.overdue;
  const text = r.approval !== "approved" || holds ? APPROVAL[r.approval] : back ? "Was approved" : "Approved, now expired";
  return {
    text,
    tone: r.approval === "not-approved" ? "none" : holds ? "holds" : "stale",
    ...(r.approvedAt ? { detail: back ? `${utc(r.approvedAt)}, since moved back to ${r.status}` : utc(r.approvedAt) } : {}),
  };
}

/**
 * What the path drawing points at: the item the governing limit belongs to, and the value it is
 * read at. Only when the limit comes from the check the path is drawn from. The drawing shows the
 * change alone, so a limit passed together with approved changes (B7) would put 10.24 barg on an
 * item the same drawing calls WITHIN; the sentence under it tells that part.
 */
export function pathCallout(row: ExplorerRow): { governingTag?: string; value?: string } {
  const line = row.governing;
  if (!line || !row.map || line.checkId !== row.map.checkId) return {};
  const node = row.map.nodes.find((n) => line.name.startsWith(`${n.tag} `));
  return node ? { governingTag: node.tag, value: `${line.value.toFixed(2)} ${line.unit}` } : {};
}
