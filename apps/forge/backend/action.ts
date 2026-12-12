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
import { missingData, verdictComment } from "./core/comment.ts";
import { explain } from "./core/explain.ts";
import { route } from "@forge/api";
import { jiraJson } from "./jira.ts";
import { type ProposalInput, buildChange, fieldsNotFor, inputsBesideKey, misnamedInputs, temperatureOrderError, unitSuspectsForChange, unreadQuantityInputs } from "./core/proposal.ts";
import type { Assessment } from "./core/verdict.ts";
import { writePackage } from "./package.ts";
import { notMocKey } from "./project.ts";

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
    missingData: missingData(a),
    engineVersion: a.engineVersion,
    computedAt: a.computedAt,
    instructions: "Report the verdict and the arithmetic exactly as given. Do not recompute or reword the numbers.",
  };
}

interface InvocationContext {
  principal?: { accountId?: string };
  accountId?: string;
  cloudId?: string;
  /** "ari:cloud:jira::site/<cloudId>" */
  installContext?: string;
}

/**
 * The work item the agent was opened on, when the call names none: Rovo passes
 * it as `context.jira.issueKey` (chat beside a work item, the editor's /ai, an
 * assigned item). It goes through the same MOC-key refusal as a typed key.
 */
export function keyFromContext(payload: { context?: unknown }): string {
  const jira = (payload.context as { jira?: { issueKey?: unknown } } | undefined)?.jira;
  return typeof jira?.issueKey === "string" ? jira.issueKey.trim() : "";
}

/** The key given, else the work item the agent is open on. */
function keyOf(payload: { issueKey?: unknown; context?: unknown }): string {
  const given = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  return given || keyFromContext(payload);
}

/** The site id, from the invocation or its install context, for the Teamwork Graph. */
export function siteOf(payload: { context?: unknown }, context?: InvocationContext): string | undefined {
  const fromPayload = (payload.context as InvocationContext | undefined) ?? {};
  const direct = context?.cloudId ?? fromPayload.cloudId;
  if (direct) return direct;
  const ari = context?.installContext ?? fromPayload.installContext;
  return ari ? /site\/([^/]+)$/.exec(ari)?.[1] : undefined;
}

/** The person calling the tool, when the invocation says who. */
export function caller(payload: { context?: unknown }, context?: InvocationContext): Who {
  const fromPayload = (payload.context as InvocationContext | undefined) ?? {};
  const accountId = context?.principal?.accountId ?? context?.accountId ?? fromPayload.principal?.accountId ?? fromPayload.accountId;
  return accountId ? { accountId } : {};
}

export async function checkChange(payload: CheckChangeInput & { context?: unknown }, context?: InvocationContext) {
  const given = typeof payload.issueKey === "string" ? payload.issueKey.trim() : "";
  const tag = typeof payload.assetTag === "string" ? payload.assetTag.trim() : "";
  // With no key and no equipment, the change is the one on the work item the agent is open on.
  const issueKey = given || (tag ? "" : keyFromContext(payload));
  try {
    // By key, the run is about a work item, so it goes into that item's history.
    if (issueKey) {
      const outside = await notMocKey(issueKey);
      if (outside) return { verdict: "ERROR", error: outside, allowedOnApproval: false };
      // The key checks the change recorded on the item; values beside it would be dropped.
      const beside = inputsBesideKey(payload as Record<string, unknown>);
      if (beside.length > 0) {
        return {
          verdict: "ERROR",
          error: `${beside.join(", ")}: given with issueKey ${issueKey}, so not checked. With a work item key the check runs on the change recorded on that item. Call again with issueKey alone to check that change, or with assetTag and the new values (no issueKey) to check those.`,
          allowedOnApproval: false,
        };
      }
      const a = (await checkIssueAndRecord(issueKey, "user", { surface: "check_change", who: caller(payload, context) })).assessment;
      console.log(`check_change ${issueKey}: ${a.status}`);
      return toolOutput(a);
    }
    // A misnamed input would be dropped and the rest checked without it.
    const misnamed = misnamedInputs(payload as Record<string, unknown>);
    if (misnamed.length > 0) {
      const names = misnamed.map((m) => `"${m.given}" is not an input; the field is "${m.meant}"`).join("; ");
      return { verdict: "ERROR", error: `${names}. Check again with that name, or the value is not checked.`, allowedOnApproval: false };
    }
    const unread = unreadQuantityInputs(payload as Record<string, unknown>);
    if (unread.length > 0) {
      const names = unread.map((n) => `"${n}"`).join(", ");
      return {
        verdict: "ERROR",
        error: `${names}: not an input of this tool, so not checked. Give the value in one of its inputs (for example densityMaxKgM3 for a density, in kg/m3), or leave it out.`,
        allowedOnApproval: false,
      };
    }
    const plant = await getPlant();
    // The panel save refuses a field the equipment does not have; so does the tool, rather
    // than checking the rest and leaving the caller to think that value was checked too.
    const tag = typeof payload.assetTag === "string" ? payload.assetTag.trim() : "";
    const item = plant.find((e) => e.tag === tag);
    const wrong = item ? fieldsNotFor(payload, item.kind) : [];
    if (item && wrong.length > 0) {
      return { verdict: "ERROR", error: `${wrong.join(", ")}: not a field of ${item.tag} (a ${item.kind}). Check again without it, or name the equipment it belongs to.`, allowedOnApproval: false };
    }
    const proposed = changeFromInputs(payload);
    // C6 would read the pair as no warming and pass the line; the panel save refuses it too.
    const order = temperatureOrderError(proposed, plant);
    if (order) return { verdict: "ERROR", error: order, allowedOnApproval: false };
    const a = checkRaw("proposed change", proposed, plant);
    console.log(`check_change ${payload.assetTag}: ${a.status}`);
    const suspects = unitSuspectsForChange(proposed, plant);
    if (!suspects.length) return toolOutput(a);
    // The panel form shows the same warning beside the field; an agent has no form.
    return {
      ...toolOutput(a),
      unitCheck: {
        values: suspects,
        instructions: "Before the verdict, tell the user each of these values is ten times or more away from the design record and may be in the wrong unit (for example a specific gravity typed as kg/m3, or psi as barg). Margin refuses the change (NEEDS_DATA) until the value is corrected or, if it is right, the plant register is corrected first.",
      },
    };
  } catch (err) {
    console.error(`check_change failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { verdict: "ERROR", error: err instanceof Error ? err.message : String(err), allowedOnApproval: false };
  }
}

/**
 * Why explain_verdict or draft_moc_package refuses values given beside the key, or null. Both read
 * the change recorded on the work item, so a value given with the key was dropped and the stored
 * change's verdict came back as if it covered it: MOC-4 (P-102, 260 mm) asked with a 300 mm
 * impeller was explained as NEEDS_MOC, allowed, though 300 mm exceeds the casing.
 */
function valuesBesideKey(tool: string, issueKey: string, payload: Record<string, unknown>): string | null {
  const beside = inputsBesideKey(payload);
  if (beside.length === 0) return null;
  return `${beside.join(", ")}: given with issueKey ${issueKey}, so not used. ${tool} reads the change recorded on that work item. Call it with issueKey alone, or call check_change with assetTag and the new values (no issueKey) to check those.`;
}

/**
 * Rovo action `explain_verdict`: the check result for a work item, in plain
 * language from a fixed template, plus the same verdict fields as check_change.
 */
export async function explainVerdict(payload: { issueKey?: string; context?: unknown }, context?: InvocationContext) {
  const issueKey = keyOf(payload);
  if (!issueKey) return { verdict: "ERROR", error: "issueKey is required, for example MOC-3", allowedOnApproval: false };
  try {
    const outside = await notMocKey(issueKey);
    if (outside) return { verdict: "ERROR", error: outside, allowedOnApproval: false };
    const beside = valuesBesideKey("explain_verdict", issueKey, payload as Record<string, unknown>);
    if (beside) return { verdict: "ERROR", error: beside, allowedOnApproval: false };
    const { assessment: a } = await checkIssueAndRecord(issueKey, "user", { surface: "explain_verdict", who: caller(payload, context) });
    return { ...toolOutput(a), explanation: explain(a) };
  } catch (err) {
    console.error(`explain_verdict failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { verdict: "ERROR", error: err instanceof Error ? err.message : String(err), allowedOnApproval: false };
  }
}

/**
 * Rovo action `draft_moc_package`, also an MCP tool: writes (or refreshes) the
 * MOC package page for a work item in Confluence and links it from the item.
 * The page is built from the engine's output only; the tool returns where it
 * is and the verdict it records.
 */
export async function draftMocPackage(payload: { issueKey?: string; context?: unknown }, context?: InvocationContext) {
  const issueKey = keyOf(payload);
  if (!issueKey) return { outcome: "ERROR", error: "issueKey is required, for example MOC-13" };
  try {
    // Before the read: a package page and a link must not land on an item in another project.
    const outside = await notMocKey(issueKey);
    if (outside) return { outcome: "ERROR", error: outside };
    const beside = valuesBesideKey("draft_moc_package", issueKey, payload as Record<string, unknown>);
    if (beside) return { outcome: "ERROR", error: beside };
    const r = await writePackage(issueKey, { who: caller(payload, context), cloudId: siteOf(payload, context) });
    return {
      outcome: r.outcome,
      page: { title: r.title, url: r.url, version: r.version },
      issueKey: r.issueKey,
      verdict: r.verdict,
      allowedOnApproval: r.allowedOnApproval,
      verdictRecord: r.recordId,
      writtenAs: r.wroteAs === "user" ? "the requesting user" : "the Margin app (Confluence refused the requesting user)",
      contents: [
        "The change with values on record and proposed",
        "The verdict and whether approval may proceed",
        "Each check with its arithmetic, formula version and estimate flag",
        "The design limits with headroom",
        "Equipment history from the Teamwork Graph (incidents, other changes, datasheets)",
        "The verdict history with change and plant-data hashes",
        "An empty sign-off table for the MOC reviewers",
      ],
      warnings: r.warnings,
      instructions: "Give the user the page link and the verdict exactly as returned. Do not summarise the page's numbers; the page holds them.",
    };
  } catch (err) {
    console.error(`draft_moc_package failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { outcome: "ERROR", error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Rovo action `post_verdict_comment`: checks the change on a MOC work item,
 * records the run, and posts the verdict with its arithmetic and the missing
 * data as a comment, as the person who asked. It approves, transitions and
 * assigns nothing; Jira refuses the comment if that person may not comment.
 */
export async function postVerdictComment(payload: { issueKey?: string; context?: unknown }, context?: InvocationContext) {
  const issueKey = keyOf(payload);
  if (!issueKey) return { outcome: "ERROR", error: "issueKey is required, for example MOC-13" };
  try {
    const outside = await notMocKey(issueKey);
    if (outside) return { outcome: "ERROR", error: outside };
    const r = await checkIssueAndRecord(issueKey, "user", { surface: "verdict-comment", who: caller(payload, context) });
    const a = r.assessment;
    const { body } = await jiraJson<{ id?: string; self?: string }>(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: "POST",
      as: "user",
      body: { body: verdictComment(a, r.recordError ? undefined : r.record.id) },
    });
    console.log(`post_verdict_comment ${issueKey}: ${a.status}, comment ${body?.id ?? "?"}`);
    return {
      outcome: "POSTED",
      issueKey,
      commentId: body?.id,
      ...toolOutput(a),
      instructions: "Tell the user the comment was posted on the work item, with the verdict exactly as returned. Do not reword the numbers.",
    };
  } catch (err) {
    console.error(`post_verdict_comment failed: ${err instanceof Error ? err.stack : String(err)}`);
    return { outcome: "ERROR", error: err instanceof Error ? err.message : String(err) };
  }
}
