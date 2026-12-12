/**
 * jira:workflowValidator. Jira calls this before the MOC approval transition.
 *
 * The engine's verdict decides: PASS and NEEDS_MOC may proceed, BLOCK and
 * NEEDS_DATA are refused with the arithmetic. Anything unexpected (Jira
 * unreachable, a bug) also refuses: an unchecked change is never approved.
 * Every run is stored in the item's verdict history, and an approval whose
 * record cannot be stored is refused too: no approval without an audit record.
 */

import { checkIssueAndRecord } from "./check.ts";
import { refusalMessage } from "./core/verdict.ts";
import { clearPending, markApproved } from "./ledger.ts";

export interface ValidatorEvent {
  issue: { key: string };
  transition?: { from?: { id: string }; to?: { id: string } };
  atlassianId?: string;
  user?: { accountId?: string };
}

export interface InvocationContext {
  principal?: { accountId?: string };
}

export interface ValidatorResult {
  result: boolean;
  errorMessage?: string;
}

/** The person making the transition, from whichever field Jira sends it in. */
export function transitioner(event: ValidatorEvent, context?: InvocationContext): string | undefined {
  return event.atlassianId ?? event.user?.accountId ?? context?.principal?.accountId;
}

export async function run(event: ValidatorEvent, context?: InvocationContext): Promise<ValidatorResult> {
  const key = event?.issue?.key;
  if (!key) return { result: false, errorMessage: "Margin: no work item in the transition event, so no check ran." };
  try {
    const accountId = transitioner(event, context);
    const transition = { from: event.transition?.from?.id, to: event.transition?.to?.id };
    const { assessment: a, raw, record, recordError } = await checkIssueAndRecord(key, "app", {
      surface: "validator",
      who: accountId ? { accountId } : {},
      transition,
    });
    console.log(`validator ${key} ${transition.from ?? "?"}->${transition.to ?? "?"}: ${a.status} (${a.headline})${recordError ? " [not recorded]" : ""}`);
    if (!a.allowed) return { result: false, errorMessage: refusalMessage(a) };
    if (recordError) {
      await clearPending(key).catch(() => undefined);
      return {
        result: false,
        errorMessage: `Margin: ${a.status}, but the verdict could not be stored in the history (${recordError}). The approval is refused until it can be recorded; try again.`,
      };
    }
    // No approval the next one cannot see: the ledger entry is part of it.
    try {
      await markApproved(key, raw, record.id);
    } catch (err) {
      await clearPending(key).catch(() => undefined);
      return {
        result: false,
        errorMessage: `Margin: ${a.status}, but the approval could not be added to the changes in force (${err instanceof Error ? err.message : String(err)}). The approval is refused until it can; try again.`,
      };
    }
    return { result: true };
  } catch (err) {
    console.error(`validator ${key}: check failed: ${err instanceof Error ? err.stack : String(err)}`);
    return {
      result: false,
      errorMessage: `Margin: the check could not run for ${key} (${err instanceof Error ? err.message : String(err)}). The transition is refused until it can.`,
    };
  }
}
