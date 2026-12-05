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
import { MOC_STATUSES, MOC_WORKFLOW_NAME, type SiteStatus, mocCreateBody } from "./core/mocWorkflow.ts";
import { jiraJson } from "./jira.ts";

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
