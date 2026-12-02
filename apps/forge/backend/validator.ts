/**
 * jira:workflowValidator. Jira calls this before the MOC approval transition.
 *
 * The engine's verdict decides: PASS and NEEDS_MOC may proceed, BLOCK and
 * NEEDS_DATA are refused with the arithmetic. Anything unexpected (Jira
 * unreachable, a bug) also refuses: an unchecked change is never approved.
 */

import { checkIssue } from "./check.ts";
import { refusalMessage } from "./core/verdict.ts";

interface ValidatorEvent {
  issue: { key: string };
  transition?: { from?: { id: string }; to?: { id: string } };
}

export interface ValidatorResult {
  result: boolean;
  errorMessage?: string;
}

export async function run(event: ValidatorEvent): Promise<ValidatorResult> {
  const key = event?.issue?.key;
  if (!key) return { result: false, errorMessage: "Margin: no work item in the transition event, so no check ran." };
  try {
    const a = await checkIssue(key, "app");
    console.log(`validator ${key} ${event.transition?.from?.id ?? "?"}->${event.transition?.to?.id ?? "?"}: ${a.status} (${a.headline})`);
    return a.allowed ? { result: true } : { result: false, errorMessage: refusalMessage(a) };
  } catch (err) {
    console.error(`validator ${key}: check failed: ${err instanceof Error ? err.stack : String(err)}`);
    return {
      result: false,
      errorMessage: `Margin: the check could not run for ${key} (${err instanceof Error ? err.message : String(err)}). The transition is refused until it can.`,
    };
  }
}
