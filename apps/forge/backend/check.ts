/**
 * One entry point for every surface (validator, panel, Rovo action, MCP tool):
 * read the change, run the engine, record the run, return an Assessment. Bad
 * input becomes a NEEDS_DATA assessment; a Jira outage or a bug is rethrown so
 * each caller can fail closed in its own way.
 */

import type { Equipment } from "@margin/engine";
import { approvedChanges } from "./approved.ts";
import { type Actor as Who, type Surface, type VerdictRecord, buildRecord } from "./core/history.ts";
import { temperatureOrderError } from "./core/proposal.ts";
import { checkRaw } from "./core/run.ts";
import { type ApprovedChange, type Together, withApproved } from "./core/together.ts";
import { type Assessment, inputProblem } from "./core/verdict.ts";
import { type Actor, readChangeProperty } from "./jira.ts";
import { getPlant } from "./plantSource.ts";
import { clearPending, markPending } from "./ledger.ts";
import { historyForIndex, indexVerdict } from "./search.ts";
import { saveRecord } from "./store.ts";

export { checkRaw };

export interface Recorded {
  assessment: Assessment;
  raw: unknown;
  record: VerdictRecord;
  /** Why the record could not be stored; undefined when it was stored. */
  recordError?: string;
  /** Why the searchable copy (issue property `margin`) could not be written; undefined when it was. */
  indexError?: string;
}

export interface RunContext {
  /** Fixed record id, for runs that must not be recorded twice. */
  id?: string;
  surface: Surface;
  who: Who;
  transition?: { from?: string; to?: string };
  /** The item's history, newest first, when the caller has already read it; saves a read for the search property. */
  records?: VerdictRecord[];
  /** Check the change on its own: Close asks about the approval and the clock, not about the next approval. */
  alone?: boolean;
  /** The project's approved changes, when the caller has already read them. */
  approved?: ApprovedChange[];
}

/**
 * A stored change whose highest liquid temperature is below the closed-in one
 * (written over REST; the panel save and check_change refuse it) would be read
 * by C6 as no warming and pass the line. Read by key, it is NEEDS_DATA instead,
 * so the Approve gate refuses it with the same message as the panel.
 */
function storedOrderProblem(issueKey: string, raw: unknown, plant: Equipment[]): Assessment | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const change = raw as Record<string, unknown>;
  const tag = typeof change["assetTag"] === "string" ? change["assetTag"].trim() : "";
  const order = temperatureOrderError({ ...change, assetTag: tag }, plant);
  return order ? inputProblem(issueKey, tag, order.replace(/\.$/, "")) : undefined;
}

/** The verdict the gate would give the stored change, at `now`: the stored-order problem first, then the engine. Records nothing. */
export function assessRaw(issueKey: string, raw: unknown, plant: Equipment[], now?: Date): Assessment {
  return storedOrderProblem(issueKey, raw, plant) ?? checkRaw(issueKey, raw, plant, now);
}

/**
 * A verdict with the project's approved changes counted in. They are read only
 * when the change passes on its own; a Jira outage throws, so the gate refuses.
 */
export async function together(issueKey: string, own: Assessment, raw: unknown, plant: Equipment[], approved?: ApprovedChange[], gate = false): Promise<Together> {
  if (!own.allowed) return { assessment: own, counted: [] };
  return withApproved(own, raw, approved ?? (await approvedChanges(issueKey, gate)), plant);
}

/**
 * Check raw change JSON for a work item, store the run in its history and copy
 * the verdict to the item's search property. Pass `plant` when the caller
 * already read it in this invocation.
 */
export async function checkAndRecordRaw(issueKey: string, raw: unknown, ctx: RunContext, plant?: Equipment[]): Promise<Recorded> {
  plant ??= await getPlant();
  const own = assessRaw(issueKey, raw, plant);
  // The Approve gate puts this change in the ledger as pending before it reads
  // the others, so an approval running at the same moment counts it, and this
  // one counts that. A refusal takes the pending entry out again.
  const gate = ctx.surface === "validator" && !ctx.alone;
  if (gate && own.allowed) await markPending(issueKey, raw);
  const { assessment, counted } = ctx.alone ? { assessment: own, counted: [] } : await together(issueKey, own, raw, plant, ctx.approved, gate);
  if (gate && own.allowed && !assessment.allowed) {
    await clearPending(issueKey).catch((err) => console.error(`ledger ${issueKey}: could not clear the pending entry: ${err instanceof Error ? err.message : String(err)}`));
  }
  const record = buildRecord({ id: ctx.id, issueKey, raw, plant, assessment, together: counted, surface: ctx.surface, actor: ctx.who, transition: ctx.transition });
  // The history read for the approval state runs beside the write.
  const history = historyForIndex(issueKey, ctx.records);
  let recordError: string | undefined;
  try {
    await saveRecord(record, plant);
  } catch (err) {
    recordError = err instanceof Error ? err.message : String(err);
    console.error(`history ${issueKey}: could not store the ${ctx.surface} record: ${recordError}`);
  }
  // A run that could not be stored is not in the history, so it does not count toward the approval either.
  const indexError = await indexVerdict({ issueKey, raw, plant, assessment, source: ctx.surface, record: recordError ? undefined : record, history });
  const out: Recorded = { assessment, raw, record };
  if (recordError) out.recordError = recordError;
  if (indexError) out.indexError = indexError;
  return out;
}

/** Read the change on a work item, check it and store the run in its history. */
export async function checkIssueAndRecord(issueKey: string, actor: Actor, ctx: RunContext): Promise<Recorded> {
  const raw = await readChangeProperty(issueKey, actor);
  return checkAndRecordRaw(issueKey, raw, ctx);
}
