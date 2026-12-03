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

import { checkIssueAndRecord, checkRaw } from "./check.ts";
import { getPlant } from "./plantSource.ts";
import type { Actor as Who } from "./core/history.ts";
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

interface InvocationContext {
  principal?: { accountId?: string };
  accountId?: string;
}

/** The person calling the tool, when the invocation says who. */
export function caller(payload: { context?: unknown }, context?: InvocationContext): Who {
  const fromPayload = (payload.context as InvocationContext | undefined) ?? {};
  const accountId = context?.principal?.accountId ?? context?.accountId ?? fromPayload.principal?.accountId ?? fromPayload.accountId;
  return accountId ? { accountId } : {};
}

export async function checkChange(payload: CheckChangeInput & { context?: unknown }, context?: InvocationContext) {
  const issueKey = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  try {
    // By key, the run is about a work item, so it goes into that item's history.
    const a = issueKey
      ? (await checkIssueAndRecord(issueKey, "user", { surface: "check_change", who: caller(payload, context) })).assessment
      : checkRaw("proposed change", changeFromInputs(payload), await getPlant());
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
export async function explainVerdict(payload: { issueKey?: string; context?: unknown }, context?: InvocationContext) {
  const issueKey = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  if (!issueKey) return { verdict: "ERROR", error: "issueKey is required, for example MOC-3", allowedOnApproval: false };
  try {
    const { assessment: a } = await checkIssueAndRecord(issueKey, "user", { surface: "explain_verdict", who: caller(payload, context) });
    return { ...toolOutput(a), explanation: explain(a) };
  } catch (err) {
    console.error(`explain_verdict failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { verdict: "ERROR", error: err instanceof Error ? err.message : String(err), allowedOnApproval: false };
  }
}
