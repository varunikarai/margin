/**
 * Backend for the Plant Explorer (jira:globalPage): every work item of the MOC
 * project with its change, the verdict computed now, and its approval state.
 *
 * Verdicts go through getPlant() and checkRaw like every other surface, and
 * are never recorded: opening the page writes nothing. The project search and
 * the change properties are read as the viewing user, so a person sees only
 * the items Jira lets them browse.
 */

import Resolver from "@forge/resolver";
import { lastClockRun } from "./clock.ts";
import { overdueFlag } from "./core/clock.ts";
import { approvedOf } from "./approved.ts";
import { type ExplorerRow, countRows, explorerRow, sortRows } from "./core/explorer.ts";
import { type ApprovalState, approvalState, changeHash, hashOf } from "./core/history.ts";
import { plantMapOrNull } from "./core/plantMap.ts";
import { checkRaw } from "./core/run.ts";
import { withApproved } from "./core/together.ts";
import { type Assessment, inputProblem } from "./core/verdict.ts";
import { getPlant } from "./plantSource.ts";
import { MAX_ITEMS, inBatches, mocProjectKey, projectItems } from "./project.ts";
import { listRecords } from "./store.ts";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The whole page in one call. Computes every verdict; records none. */
export async function getExplorer(now?: Date) {
  const project = await mocProjectKey();
  const plant = await getPlant();
  const plantHash = hashOf(plant);
  const { items, truncated } = await projectItems(project);
  let clockError: string | undefined;
  const clock = await lastClockRun().catch((err: unknown) => {
    clockError = message(err);
    console.error(`explorer: could not read the C4 clock: ${clockError}`);
    return undefined;
  });
  let historyFailures = 0;
  const found: ExplorerRow[] = await inBatches(items, async ({ issue, raw }) => {
    if (raw === undefined) return explorerRow(issue, raw, null, undefined, overdueFlag(clock, issue.key));
    // One change the engine cannot compute shows as NEEDS_DATA on its row instead of
    // failing the whole page (a value near 1e308 overflows to Infinity in the engine).
    let assessment: Assessment;
    try {
      assessment = withApproved(checkRaw(issue.key, raw, plant, now), raw, approvedOf(items, issue.key), plant).assessment;
    } catch (err) {
      console.error(`explorer ${issue.key}: the check could not run: ${message(err)}`);
      const tag = typeof (raw as { assetTag?: unknown })?.assetTag === "string" ? (raw as { assetTag: string }).assetTag : "?";
      assessment = inputProblem(issue.key, tag, new Error(`the check could not run: ${message(err)}`), now);
    }
    let state: ApprovalState | undefined;
    try {
      state = approvalState(await listRecords(issue.key), changeHash(raw), plantHash);
    } catch (err) {
      historyFailures++;
      console.error(`explorer ${issue.key}: could not read the history: ${message(err)}`);
    }
    return explorerRow(issue, raw, assessment, state, overdueFlag(clock, issue.key), plantMapOrNull(assessment, plant));
  });
  const rows = sortRows(found);
  const warnings: string[] = [];
  if (truncated) warnings.push(`Only the newest ${MAX_ITEMS} work items in ${project} are listed.`);
  if (historyFailures) {
    warnings.push(`The verdict history of ${historyFailures} item${historyFailures === 1 ? "" : "s"} could not be read, so their approval state shows as unknown.`);
  }
  if (clockError) warnings.push(`The daily C4 clock's last run could not be read: ${clockError}`);
  return {
    project,
    rows,
    counts: countRows(rows),
    warnings,
    computedAt: (now ?? new Date()).toISOString(),
    clock: clock ? { at: clock.at, checked: clock.checked, overdue: clock.overdue.length } : null,
  };
}

const resolver = new Resolver();

resolver.define("getExplorer", async () =>
  getExplorer().catch((err: unknown) => {
    console.error(`explorer: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The plant explorer could not load: ${message(err)}` };
  }),
);

export const handler = resolver.getDefinitions();
