/**
 * One entry point for every surface (validator, panel, Rovo action, MCP tool):
 * read the change, run the engine, record the run, return an Assessment. Bad
 * input becomes a NEEDS_DATA assessment; a Jira outage or a bug is rethrown so
 * each caller can fail closed in its own way.
 */

import type { Equipment } from "@margin/engine";
import { type Actor as Who, type Surface, type VerdictRecord, buildRecord } from "./core/history.ts";
import { temperatureOrderError } from "./core/proposal.ts";
import { checkRaw } from "./core/run.ts";
import { type Assessment, inputProblem } from "./core/verdict.ts";
import { type Actor, readChangeProperty } from "./jira.ts";
import { getPlant } from "./plantSource.ts";
import { saveRecord } from "./store.ts";

export { checkRaw };

export interface Recorded {
  assessment: Assessment;
  raw: unknown;
  record: VerdictRecord;
  /** Why the record could not be stored; undefined when it was stored. */
  recordError?: string;
}

export interface RunContext {
  /** Fixed record id, for runs that must not be recorded twice. */
  id?: string;
  surface: Surface;
  who: Who;
  transition?: { from?: string; to?: string };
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

/** Check raw change JSON for a work item and store the run in its history. Pass `plant` when the caller already read it in this invocation. */
export async function checkAndRecordRaw(issueKey: string, raw: unknown, ctx: RunContext, plant?: Equipment[]): Promise<Recorded> {
  plant ??= await getPlant();
  const assessment = storedOrderProblem(issueKey, raw, plant) ?? checkRaw(issueKey, raw, plant);
  const record = buildRecord({ id: ctx.id, issueKey, raw, plant, assessment, surface: ctx.surface, actor: ctx.who, transition: ctx.transition });
  try {
    await saveRecord(record, plant);
    return { assessment, raw, record };
  } catch (err) {
    const recordError = err instanceof Error ? err.message : String(err);
    console.error(`history ${issueKey}: could not store the ${ctx.surface} record: ${recordError}`);
    return { assessment, raw, record, recordError };
  }
}

/** Read the change on a work item, check it and store the run in its history. */
export async function checkIssueAndRecord(issueKey: string, actor: Actor, ctx: RunContext): Promise<Recorded> {
  const raw = await readChangeProperty(issueKey, actor);
  return checkAndRecordRaw(issueKey, raw, ctx);
}
