/**
 * jira:workflowValidator on the MOC workflow's Close transition.
 *
 * The temporary-change clock (C4) decides first. A temporary change past its
 * approved end is refused: the person takes "Close: temporary change removed"
 * or "Extend: new review" instead, so the decision is on record.
 *
 * The design limits were checked on Approve, and that approval stands unless
 * it no longer covers the change: the plant data changed since (a register
 * import) or the change itself was edited. Then, if the change as it is now
 * would be refused, Close refuses too and the change goes back through
 * Approve. The run is stored in the verdict history like every other, and
 * anything unexpected refuses (fail closed), a history that cannot be read
 * included.
 */

import { checkIssueAndRecord } from "./check.ts";
import { approvalState } from "./core/history.ts";
import { closeGate } from "./core/mocWorkflow.ts";
import { markClosed } from "./ledger.ts";
import { listRecords } from "./store.ts";
import { type ValidatorEvent, type InvocationContext, type ValidatorResult, transitioner } from "./validator.ts";

export async function run(event: ValidatorEvent, context?: InvocationContext): Promise<ValidatorResult> {
  const key = event?.issue?.key;
  if (!key) return { result: false, errorMessage: "Margin: no work item in the transition event, so no check ran." };
  try {
    const accountId = transitioner(event, context);
    const transition = { from: event.transition?.from?.id, to: event.transition?.to?.id };
    // The approval is read from the history as it was before this run; a close record is never an approval.
    const [{ assessment, record, recordError }, records] = await Promise.all([
      checkIssueAndRecord(key, "app", {
        surface: "close-validator",
        alone: true,
        who: accountId ? { accountId } : {},
        transition,
      }),
      listRecords(key),
    ]);
    const d = closeGate(assessment, approvalState(records, record.changeHash, record.plantHash));
    console.log(`close-validator ${key}: ${d.allowed ? "allowed" : "refused"} (${assessment.status})${recordError ? " [not recorded]" : ""}`);
    if (!d.allowed) return { result: false, errorMessage: d.message };
    if (recordError) {
      return {
        result: false,
        errorMessage: `Margin: the close check could not be stored in the history (${recordError}). The close is refused until it can be recorded; try again.`,
      };
    }
    // A temporary change leaves the changes in force; a permanent one stays until
    // the register shows it. If this write fails the entry keeps counting, which
    // only refuses more, so the close is not held up for it.
    await markClosed(key).catch((err) => console.error(`ledger ${key}: could not mark it closed: ${err instanceof Error ? err.message : String(err)}`));
    return { result: true };
  } catch (err) {
    console.error(`close-validator ${key}: check failed: ${err instanceof Error ? err.stack : String(err)}`);
    return {
      result: false,
      errorMessage: `Margin: the close check could not run for ${key} (${err instanceof Error ? err.message : String(err)}). The transition is refused until it can.`,
    };
  }
}
