/**
 * Rovo action `check_change`, also exposed as an MCP tool through rovo:mcp.
 *
 * Two ways to call it:
 *  - with `issueKey`: checks the change recorded on that work item;
 *  - with `assetTag` and the new values: checks a proposed change directly.
 *
 * The output carries the verdict and the arithmetic word for word, so an agent
 * only has to relay it. No language model is involved in the verdict.
 */

import { checkIssue, checkRaw } from "./check.ts";
import { explain } from "./core/explain.ts";
import { type ProposalInput, buildChange } from "./core/proposal.ts";
import type { Assessment } from "./core/verdict.ts";

export type CheckChangeInput = ProposalInput & { issueKey?: string };

/** Action inputs → the change JSON the engine reads (shared with the panel form). */
export const changeFromInputs = buildChange;

/** The tool output: plain JSON, verdict first, then the trace. */
export function toolOutput(a: Assessment) {
  return {
    verdict: a.status,
    allowedOnApproval: a.allowed,
    headline: a.headline,
    limits: a.limits,
    checks: a.checks.map((c) => ({
      check: c.checkId,
      status: c.status,
      estimate: c.estimate,
      arithmetic: c.arithmetic,
      notes: c.notes,
      formulaVersion: c.formulaVersion,
    })),
    engineVersion: a.engineVersion,
    computedAt: a.computedAt,
    instructions: "Report the verdict and the arithmetic exactly as given. Do not recompute or reword the numbers.",
  };
}

export async function checkChange(payload: CheckChangeInput & { context?: unknown }) {
  const issueKey = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  try {
    const a = issueKey
      ? await checkIssue(issueKey, "user")
      : checkRaw("proposed change", changeFromInputs(payload));
    console.log(`check_change ${issueKey || payload.assetTag}: ${a.status}`);
    return toolOutput(a);
  } catch (err) {
    console.error(`check_change failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { verdict: "ERROR", error: err instanceof Error ? err.message : String(err), allowedOnApproval: false };
  }
}

/**
 * Rovo action `explain_verdict`: the check result for a work item, in plain
 * language from a fixed template, plus the same verdict fields as check_change.
 */
export async function explainVerdict(payload: { issueKey?: string }) {
  const issueKey = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  if (!issueKey) return { verdict: "ERROR", error: "issueKey is required, for example MOC-3", allowedOnApproval: false };
  try {
    const a = await checkIssue(issueKey, "user");
    return { ...toolOutput(a), explanation: explain(a) };
  } catch (err) {
    console.error(`explain_verdict failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { verdict: "ERROR", error: err instanceof Error ? err.message : String(err), allowedOnApproval: false };
  }
}
