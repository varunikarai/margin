/**
 * jira:workflowValidator on the MOC workflow's Close transition.
 *
 * The design limits were checked on Approve; here only the temporary-change
 * clock (C4) decides. A temporary change past its approved end is refused:
 * the person takes "Close: temporary change removed" or "Extend: new review"
 * instead, so the decision is on record. The run is stored in the verdict
 * history like every other, and anything unexpected refuses (fail closed).
 */

import { checkIssueAndRecord } from "./check.ts";
import { closeGate } from "./core/mocWorkflow.ts";
import { type ValidatorEvent, type InvocationContext, type ValidatorResult, transitioner } from "./validator.ts";

export async function run(event: ValidatorEvent, context?: InvocationContext): Promise<ValidatorResult> {
  const key = event?.issue?.key;
  if (!key) return { result: false, errorMessage: "Margin: no work item in the transition event, so no check ran." };
  try {
    const accountId = transitioner(event, context);
    const transition = { from: event.transition?.from?.id, to: event.transition?.to?.id };
    const { assessment, recordError } = await checkIssueAndRecord(key, "app", {
      surface: "close-validator",
      who: accountId ? { accountId } : {},
      transition,
    });
    const d = closeGate(assessment);
    console.log(`close-validator ${key}: ${d.allowed ? "allowed" : "refused"} (${assessment.status})${recordError ? " [not recorded]" : ""}`);
    if (!d.allowed) return { result: false, errorMessage: d.message };
    if (recordError) {
      return {
        result: false,
        errorMessage: `Margin: the close check could not be stored in the history (${recordError}). The close is refused until it can be recorded; try again.`,
      };
    }
    return { result: true };
  } catch (err) {
    console.error(`close-validator ${key}: check failed: ${err instanceof Error ? err.stack : String(err)}`);
    return {
      result: false,
      errorMessage: `Margin: the close check could not run for ${key} (${err instanceof Error ? err.message : String(err)}). The transition is refused until it can.`,
    };
  }
}
