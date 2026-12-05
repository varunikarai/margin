/**
 * Setup for the Margin MOC workflow (core/mocWorkflow.ts holds its shape).
 *
 * 1. ensureMocWorkflow: find the global workflow by name, or create it with
 *    its statuses. A status that already exists on the site (same name) is
 *    reused unchanged, never edited. The validators are added afterwards by
 *    setup's wireValidator, the same path every workflow goes through.
 * 2. assignMocWorkflow: move the MOC project onto a workflow scheme that maps
 *    the change work type to the MOC workflow, only when the project still has
 *    the To Do / In Progress / Done workflow Margin created it with. Every
 *    other work type keeps the workflow it has. Other projects are never
 *    touched: their schemes and workflows are not read for writing.
 *
 * Both are idempotent: a re-run finds what exists and changes nothing.
 * Needs manage:jira-configuration (already granted for the validator).
 */

import { route } from "@forge/api";
import {
  MOC_SCHEME_NAME,
  MOC_STATUSES,
  MOC_WORKFLOW_NAME,
  type SiteStatus,
  isTemplateSetup,
  mocCreateBody,
  statusMappings,
} from "./core/mocWorkflow.ts";
import type { StatusRead, WfRead } from "./core/workflow.ts";
import { jiraJson } from "./jira.ts";

export interface MocProject {
  id: string;
  key: string;
}

/** The clock and the wait between task polls; replaced in tests. */
export const deps = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now: () => Date.now() };

/** How long setup waits for Jira's scheme switch before leaving it to finish on its own. */
export const SWITCH_POLLS = 8;
export const SWITCH_POLL_MS = 1500;

async function findWorkflow(name: string): Promise<{ id: string; name: string } | undefined> {
  const r = await jiraJson<{ values?: { id: string; name: string }[] }>(route`/rest/api/3/workflows/search?queryString=${name}&maxResults=50`);
  return (r.body.values ?? []).find((w) => w.name === name);
}

async function searchStatuses(name: string): Promise<SiteStatus[]> {
  const r = await jiraJson<{ values?: SiteStatus[] }>(route`/rest/api/3/statuses/search?searchString=${name}&maxResults=200`);
  return r.body.values ?? [];
}

/** Find or create the Margin MOC workflow. Returns what it did, one line each. */
export async function ensureMocWorkflow(): Promise<string[]> {
  if (await findWorkflow(MOC_WORKFLOW_NAME)) return [`${MOC_WORKFLOW_NAME}: exists, reused`];
  const site = (await Promise.all(MOC_STATUSES.map((s) => searchStatuses(s.name)))).flat();
  const { body, notes } = mocCreateBody(site);
  const r = await jiraJson<{ workflows?: { id: string; name: string }[] }>(route`/rest/api/3/workflows/create`, { method: "POST", body });
  const id = r.body.workflows?.find((w) => w.name === MOC_WORKFLOW_NAME)?.id ?? "?";
  const reused = body.statuses.filter((s) => s.id !== undefined).map((s) => s.name);
  return [
    ...notes,
    `${MOC_WORKFLOW_NAME}: created (id ${id}) with ${body.statuses.length} statuses${reused.length ? `, reusing ${reused.join(", ")}` : ""}`,
  ];
}

interface Scheme {
  id?: number;
  name?: string;
  defaultWorkflow?: string;
  issueTypeMappings?: Record<string, string>;
}

async function readWorkflow(name: string): Promise<{ wf: WfRead; statuses: StatusRead[] }> {
  const r = await jiraJson<{ workflows: WfRead[]; statuses: StatusRead[] }>(route`/rest/api/3/workflows`, {
    method: "POST",
    body: { workflowNames: [name] },
  });
  const wf = r.body.workflows.find((w) => w.name === name);
  if (!wf) throw new Error(`workflow "${name}" cannot be read`);
  const used = new Set(wf.statuses.map((s) => s.statusReference));
  return { wf, statuses: r.body.statuses.filter((s) => used.has(s.statusReference)) };
}

async function findScheme(name: string): Promise<Scheme | undefined> {
  for (let startAt = 0; startAt < 5000; startAt += 50) {
    const r = await jiraJson<{ values?: Scheme[]; isLast?: boolean }>(route`/rest/api/3/workflowscheme?startAt=${startAt}&maxResults=50`);
    const found = (r.body.values ?? []).find((s) => s.name === name);
    if (found) return found;
    if (r.body.isLast !== false || (r.body.values ?? []).length === 0) return undefined;
  }
  return undefined;
}

interface Task {
  id?: string;
  status?: string;
  message?: string;
}

/**
 * Follow Jira's async task to its end, for at most SWITCH_POLLS polls and
 * never past `deadline` (ms since the epoch): setup runs in a function with a
 * 25 s limit, and on the dev site a first install had used 14 s before the
 * switch and timed out waiting. Jira finishes the switch either way.
 */
async function waitForTask(first: Task | undefined, deadline: number): Promise<string> {
  if (!first?.id) return "switch requested (Jira returned no task to follow)";
  const id = first.id;
  let task: Task = first;
  for (let i = 0; ; i++) {
    const status = task.status ?? "?";
    if (status === "COMPLETE") return `switch complete (task ${id})`;
    if (["FAILED", "CANCELLED", "DEAD"].includes(status)) throw new Error(`the workflow scheme switch ${status} (task ${id}): ${task.message ?? "no message"}`);
    if (i >= SWITCH_POLLS || deps.now() + SWITCH_POLL_MS > deadline) return `switch still running (task ${id}, ${status}); Jira finishes it on its own`;
    await deps.sleep(SWITCH_POLL_MS);
    task = { id, ...(await jiraJson<Task>(route`/rest/api/3/task/${id}`)).body };
  }
}

/**
 * Put the MOC project's change work type on the MOC workflow, if the project
 * still has its template workflow. Returns what it did, one line each.
 */
export async function assignMocWorkflow(project: MocProject, changeTypeId: string, deadline = Number.POSITIVE_INFINITY): Promise<string[]> {
  const assoc = await jiraJson<{ values?: { workflowScheme: Scheme }[] }>(route`/rest/api/3/workflowscheme/project?projectId=${project.id}`);
  const current = assoc.body.values?.[0]?.workflowScheme;
  if (!current) throw new Error(`project ${project.key} has no workflow scheme Jira will name`);
  if (current.name === MOC_SCHEME_NAME) return [`project ${project.key} already uses ${MOC_SCHEME_NAME}`];

  const currentName = current.issueTypeMappings?.[changeTypeId] ?? current.defaultWorkflow;
  if (!currentName) throw new Error(`project ${project.key}: no workflow for work type ${changeTypeId}`);
  const old = await readWorkflow(currentName);
  if (!isTemplateSetup(old.statuses)) {
    return [
      `project ${project.key} has its own workflow "${currentName}" (${old.statuses.map((s) => s.name).join(", ")}); left as it is. ` +
        `Margin's approval check is on its transitions into Done. To use ${MOC_WORKFLOW_NAME}, see INSTALL.md.`,
    ];
  }

  const lines: string[] = [];
  let scheme = await findScheme(MOC_SCHEME_NAME);
  if (!scheme) {
    const created = await jiraJson<Scheme>(route`/rest/api/3/workflowscheme`, {
      method: "POST",
      body: {
        name: MOC_SCHEME_NAME,
        description: `Plant changes on ${MOC_WORKFLOW_NAME}; every other work type keeps its workflow. Created by Margin for project ${project.key}.`,
        defaultWorkflow: current.defaultWorkflow ?? currentName,
        issueTypeMappings: { ...(current.issueTypeMappings ?? {}), [changeTypeId]: MOC_WORKFLOW_NAME },
      },
    });
    scheme = created.body;
    lines.push(`${MOC_SCHEME_NAME}: created (id ${scheme.id ?? "?"})`);
  } else {
    lines.push(`${MOC_SCHEME_NAME}: exists (id ${scheme.id ?? "?"}), reused`);
  }
  if (scheme.id === undefined) throw new Error(`${MOC_SCHEME_NAME} has no id`);

  const moc = await readWorkflow(MOC_WORKFLOW_NAME);
  const mappings = statusMappings(
    old.statuses,
    moc.statuses.filter((s) => s.id !== undefined).map((s) => ({ id: s.id as string, name: s.name })),
  );
  const r = await jiraJson<Task>(route`/rest/api/3/workflowscheme/project/switch`, {
    method: "POST",
    body: {
      projectId: project.id,
      targetSchemeId: String(scheme.id),
      mappingsByIssueTypeOverride: [{ issueTypeId: changeTypeId, statusMappings: mappings }],
    },
    accept: [303],
  });
  lines.push(`project ${project.key}: ${await waitForTask(r.body, deadline)}`);
  return lines;
}
