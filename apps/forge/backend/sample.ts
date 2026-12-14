/**
 * "Remove sample data" and "Re-create sample data" on the Margin admin page.
 *
 * Remove deletes a work item only when all three agree: setup recorded it
 * under a slot (margin.demo or margin.records on Margin's project), the item's
 * margin.sample marker names that same slot and project, and the item is
 * still in that project. Anything else is left and listed. It never deletes
 * the project, its workflow or scheme, a status, the Confluence pages (Margin
 * holds no Confluence delete permission) or the verdict history. Afterwards
 * setup seeds no sample on an upgrade until "Re-create sample data".
 *
 * Re-create clears that and puts one setup run on the setup queue (the same
 * consumer an install uses, with 300 s): it recreates the missing items and
 * reuses everything else.
 */

import { route } from "@forge/api";
import { Queue } from "@forge/events";
import { DEMO_CHANGES } from "./core/demo.ts";
import { DEMO_INCIDENTS } from "./core/records.ts";
import { type Actor, JiraError, jiraJson } from "./jira.ts";
import { DEMO_PROPERTY, SAMPLE_PROPERTY, type SampleMarker, type SetupStatus, readSetupMarker, readSetupStatus, writeSetupMarker } from "./marker.ts";
import { mocProjectKey } from "./project.ts";
import { RECORDS_PROPERTY, readState } from "./records.ts";
import { SETUP_QUEUE, readDemoKeys } from "./setup.ts";

export interface SampleItem {
  slot: string;
  key: string;
  summary: string;
}

export interface SampleStatus {
  projectKey: string;
  /** False when the project is missing or was not set up by Margin. */
  ours: boolean;
  items: SampleItem[];
  removedAt?: string;
  setup?: SetupStatus;
  setupError?: string;
}

const SUMMARIES: Record<string, string> = Object.fromEntries([...DEMO_CHANGES, ...DEMO_INCIDENTS].map((d) => [d.slot, d.summary]));

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function recorded(projectKey: string): Promise<SampleItem[]> {
  const [demo, records] = await Promise.all([readDemoKeys(projectKey), readState(projectKey)]);
  return Object.entries({ ...demo, ...records.items }).map(([slot, key]) => ({ slot, key, summary: SUMMARIES[slot] ?? slot }));
}

async function projectExists(key: string): Promise<boolean> {
  try {
    await jiraJson(route`/rest/api/3/project/${key}`);
    return true;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return false;
    throw e;
  }
}

/** What the admin page shows: Margin's project, its sample items and the last setup run. */
export async function sampleStatus(): Promise<SampleStatus> {
  const projectKey = await mocProjectKey();
  let setup: SetupStatus | undefined;
  let setupError: string | undefined;
  try {
    setup = await readSetupStatus();
  } catch (e) {
    setupError = message(e);
  }
  const marker = (await projectExists(projectKey)) ? await readSetupMarker(projectKey) : undefined;
  if (!marker) return { projectKey, ours: false, items: [], setup, setupError };
  return { projectKey, ours: true, items: await recorded(projectKey), removedAt: marker.sampleRemoved, setup, setupError };
}

export interface RemoveResult {
  projectKey: string;
  deleted: SampleItem[];
  /** Already gone when Remove ran. */
  gone: SampleItem[];
  /** Left in place, with the reason. */
  kept: (SampleItem & { reason: string })[];
  error?: string;
}

interface IssueRead {
  fields?: { project?: { key?: string }; subtasks?: { key?: string }[] };
  properties?: Record<string, unknown>;
}

/** Why an item may not be deleted, or null when it is setup's sample item. */
export function notSample(item: SampleItem, projectKey: string, read: IssueRead): string | null {
  if (read.fields?.project?.key !== projectKey) return `it is no longer in ${projectKey}`;
  const mark = read.properties?.[SAMPLE_PROPERTY] as SampleMarker | undefined;
  if (!mark) return "it has no Margin sample marker";
  if (mark.slot !== item.slot || mark.project !== projectKey) return `its sample marker names ${mark.slot} in ${mark.project}, not ${item.slot}`;
  // Setup makes no sub-tasks, so these are someone's own, and Jira deletes them with their parent.
  const subs = read.fields?.subtasks ?? [];
  if (subs.length > 0) return `it has sub-tasks (${subs.map((t) => t.key ?? "?").join(", ")}), which would be deleted with it`;
  return null;
}

async function deleteIssue(key: string): Promise<void> {
  // Never with deleteSubtasks: Jira then refuses an item that got a sub-task after it was read.
  const attempt = (as: Actor) => jiraJson(route`/rest/api/3/issue/${key}`, { method: "DELETE", as });
  try {
    await attempt("app");
  } catch (e) {
    // The project's permission scheme may give Delete work items to the admin but not the app.
    if (!(e instanceof JiraError && (e.status === 403 || e.status === 401))) throw e;
    await attempt("user");
  }
}

/** Items handled at once: ten items in about two round trips, well inside a resolver's 25 s. */
const PARALLEL = 5;

async function removeOne(item: SampleItem, projectKey: string): Promise<{ outcome: "deleted" | "gone" } | { outcome: "kept"; reason: string }> {
  let read: IssueRead;
  try {
    read = (await jiraJson<IssueRead>(route`/rest/api/3/issue/${item.key}?fields=project,subtasks&properties=${SAMPLE_PROPERTY}`)).body;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return { outcome: "gone" };
    return { outcome: "kept", reason: `it could not be read: ${message(e)}` };
  }
  const why = notSample(item, projectKey, read);
  if (why) return { outcome: "kept", reason: why };
  try {
    await deleteIssue(item.key);
    return { outcome: "deleted" };
  } catch (e) {
    return { outcome: "kept", reason: `Jira refused the delete: ${message(e)}` };
  }
}

/** Delete setup's sample items from Margin's project. `by` is the admin's account id. */
export async function removeSample(by: string | undefined, now = new Date()): Promise<RemoveResult> {
  const projectKey = await mocProjectKey();
  const result: RemoveResult = { projectKey, deleted: [], gone: [], kept: [] };
  const marker = (await projectExists(projectKey)) ? await readSetupMarker(projectKey) : undefined;
  if (!marker) return { ...result, error: `${projectKey} was not set up by Margin, so nothing in it is removed.` };

  const items = await recorded(projectKey);
  for (let i = 0; i < items.length; i += PARALLEL) {
    const batch = items.slice(i, i + PARALLEL);
    const outcomes = await Promise.all(batch.map((it) => removeOne(it, projectKey)));
    outcomes.forEach((o, j) => {
      const it = batch[j]!;
      if (o.outcome === "kept") result.kept.push({ ...it, reason: o.reason });
      else result[o.outcome].push(it);
    });
  }

  // What is left on record is only what was kept, so a later remove sees the same items.
  const keptSlots = new Set(result.kept.map((k) => k.slot));
  const demo = await readDemoKeys(projectKey);
  const records = await readState(projectKey);
  const keep = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).filter(([slot]) => keptSlots.has(slot)));
  await jiraJson(route`/rest/api/3/project/${projectKey}/properties/${DEMO_PROPERTY}`, { method: "PUT", body: keep(demo) });
  // The datasheet pages stay (and are reused on re-create), so their ids stay on record.
  await jiraJson(route`/rest/api/3/project/${projectKey}/properties/${RECORDS_PROPERTY}`, { method: "PUT", body: { ...records, items: keep(records.items) } });
  await writeSetupMarker(projectKey, { ...marker, by: "margin", sampleRemoved: now.toISOString(), ...(by ? { removedBy: by } : {}) });
  console.log(
    `sample: removed from ${projectKey} by ${by ?? "?"}: deleted ${result.deleted.map((d) => d.key).join(", ") || "none"}` +
      (result.gone.length ? `, already gone ${result.gone.map((d) => d.key).join(", ")}` : "") +
      (result.kept.length ? `, kept ${result.kept.map((k) => `${k.key} (${k.reason})`).join(", ")}` : ""),
  );
  return result;
}

/** Clear the removal and queue one setup run to seed the sample again. */
export async function recreateSample(by: string | undefined): Promise<{ queued: boolean; jobId?: string; error?: string }> {
  const projectKey = await mocProjectKey();
  const marker = (await projectExists(projectKey)) ? await readSetupMarker(projectKey) : undefined;
  if (marker?.sampleRemoved) {
    const { sampleRemoved: _r, removedBy: _b, ...rest } = marker;
    await writeSetupMarker(projectKey, { ...rest, by: "margin" });
  }
  // The admin asking is the lead if setup has to create the project again.
  const body: Record<string, string> = { eventType: "margin:recreate-sample" };
  if (by) body["upgraderAccountId"] = by;
  try {
    const { jobId } = await new Queue({ key: SETUP_QUEUE }).push({ body, concurrency: { key: SETUP_QUEUE, limit: 1 } });
    console.log(`sample: re-create queued by ${by ?? "?"} (job ${jobId})`);
    return { queued: true, jobId };
  } catch (e) {
    return { queued: false, error: `The setup run could not be queued: ${message(e)}` };
  }
}
