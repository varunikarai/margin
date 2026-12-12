/**
 * The latest verdict on a work item, in the shape Jira indexes for JQL (the
 * `jira:entityProperty` module in manifest.yml indexes the issue property
 * `margin`). Pure: no Forge APIs here; backend/search.ts writes it.
 *
 *   project = MOC AND issue.property[margin].verdict = BLOCK
 *   project = MOC AND marginOverdue = yes
 *
 * The property is a search index, not a record. The verdict history (app
 * properties, see store.ts) stays the record of what the engine said; this
 * only copies the engine's latest answer so Jira can search it. It never
 * computes or changes a verdict.
 */

import type { Status } from "@margin/engine";
import { changeTypeOf, clockLine } from "./explorer.ts";
import type { ApprovalState, Surface } from "./history.ts";
import type { Assessment } from "./verdict.ts";

/** The issue property key. JQL: `issue.property[margin].<path>`. */
export const SEARCH_PROPERTY = "margin";

/** Who computed the verdict: a surface that recorded a run, or the daily C4 clock (which records none). */
export type SearchSource = Surface | "c4-clock" | "backfill";

export type YesNo = "yes" | "no";

/** Every field is a string or a list of strings, so JQL compares them as written. */
export interface SearchVerdict {
  /** The engine's verdict, unchanged: PASS, NEEDS_MOC, NEEDS_DATA or BLOCK. */
  verdict: Status;
  /** Whether the approval transition would let it through (PASS and NEEDS_MOC). */
  allowed: YesNo;
  /** The check that decided the verdict: the first BLOCK, else the first NEEDS_DATA; "none" when allowed. */
  failingCheck: string;
  /** Every check that came out BLOCK or NEEDS_DATA, in engine order. */
  failingChecks: string[];
  /**
   * "yes": approved, and neither the change nor the plant data moved since.
   * "no": approved, but one moved. "none": never approved. "unknown": the
   * history could not be read when this was written.
   */
  approvalHolds: YesNo | "none" | "unknown";
  /** Why an approval no longer holds, when it does not. */
  approval: "holds" | "edited" | "plant-changed" | "none" | "unknown";
  temporary: YesNo;
  /** C4 says the temporary change is past its approved end. */
  overdue: YesNo;
  assetTag: string;
  headline: string;
  /** ISO instant the engine ran at. */
  checkedAt: string;
  source: SearchSource;
  /** The verdict record this copies; absent when the run was not recorded (the clock). */
  recordId?: string;
  engineVersion: string;
}

export interface SearchInput {
  assessment: Assessment;
  /** The change JSON the engine checked (the `margin.change` property). */
  raw: unknown;
  /** Approval state from the item's history, this run included; undefined when the history could not be read. */
  approval: ApprovalState | undefined;
  source: SearchSource;
  recordId?: string;
}

export function failingChecks(a: Assessment): { first: string; all: string[] } {
  const all = a.checks.filter((c) => c.status === "BLOCK" || c.status === "NEEDS_DATA").map((c) => c.checkId);
  if (a.allowed) return { first: "none", all };
  const decisive = a.checks.find((c) => c.status === "BLOCK") ?? a.checks.find((c) => c.status === "NEEDS_DATA");
  return { first: decisive?.checkId ?? "none", all };
}

function approvalOf(s: ApprovalState | undefined): Pick<SearchVerdict, "approvalHolds" | "approval"> {
  if (!s) return { approvalHolds: "unknown", approval: "unknown" };
  if (!s.approved) return { approvalHolds: "none", approval: "none" };
  if (s.changeEdited) return { approvalHolds: "no", approval: "edited" };
  if (s.plantChanged) return { approvalHolds: "no", approval: "plant-changed" };
  return { approvalHolds: "yes", approval: "holds" };
}

export function searchVerdict(i: SearchInput): SearchVerdict {
  const a = i.assessment;
  const failing = failingChecks(a);
  const out: SearchVerdict = {
    verdict: a.status,
    allowed: a.allowed ? "yes" : "no",
    failingCheck: failing.first,
    failingChecks: failing.all,
    ...approvalOf(i.approval),
    temporary: changeTypeOf(i.raw) === "temporary" ? "yes" : "no",
    overdue: clockLine(a)?.status === "BLOCK" ? "yes" : "no",
    assetTag: a.assetTag,
    headline: a.headline,
    checkedAt: new Date(a.computedAt).toISOString(),
    source: i.source,
    engineVersion: a.engineVersion,
  };
  if (i.recordId) out.recordId = i.recordId;
  return out;
}
