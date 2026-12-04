/**
 * Seeds the plant records next to the demo changes (see core/records.ts):
 * incident work items, "Relates" links between changes and incidents on the
 * same equipment, and a datasheet page per piece of equipment in Confluence,
 * linked from each of its work items. This is the history the panel reads
 * back from the Teamwork Graph.
 *
 * Idempotent: item keys, page ids and a hash of each page body live in a
 * project property (it survives an uninstall), links are only added when
 * missing, and remote links are keyed by a stable globalId, so a reinstall
 * or upgrade never duplicates anything. Each part logs and carries on.
 */

import { route } from "@forge/api";
import { DEMO_CHANGES } from "./core/demo.ts";
import { hashOf } from "./core/history.ts";
import { DATASHEET_TAGS, DEMO_INCIDENTS, DEMO_LINKS, datasheetBody, datasheetTitle, slotsForTag } from "./core/records.ts";
import { type Actor, JiraError, confluenceJson, jiraJson } from "./jira.ts";
import { getPlant } from "./plantSource.ts";

export const RECORDS_PROPERTY = "margin.records";

interface Project {
  id: string;
  key: string;
  issueTypes: { id: string; name: string; subtask: boolean }[];
}

export interface RecordsState {
  items: Record<string, string>;
  spaceKey?: string;
  pages: Record<string, { id: string; hash: string }>;
}

export function spaceKey(): string {
  return (process.env["MARGIN_CONFLUENCE_SPACE"] ?? "PLANT").trim();
}

function adf(text: string) {
  return { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

async function readState(projectKey: string): Promise<RecordsState> {
  try {
    const r = await jiraJson<{ value?: Partial<RecordsState> }>(route`/rest/api/3/project/${projectKey}/properties/${RECORDS_PROPERTY}`);
    return { items: r.body.value?.items ?? {}, pages: r.body.value?.pages ?? {}, spaceKey: r.body.value?.spaceKey };
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return { items: {}, pages: {} };
    throw e;
  }
}

async function exists(key: string): Promise<boolean> {
  try {
    await jiraJson(route`/rest/api/3/issue/${key}?fields=summary`);
    return true;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return false;
    throw e;
  }
}

/** Create (or find) the incident work items. */
export async function seedIncidents(project: Project, state: RecordsState): Promise<void> {
  const type =
    project.issueTypes.find((t) => !t.subtask && /incident/i.test(t.name)) ??
    project.issueTypes.find((t) => !t.subtask && /bug/i.test(t.name)) ??
    project.issueTypes.find((t) => !t.subtask);
  if (!type) throw new Error(`project ${project.key} has no standard work type`);
  for (const inc of DEMO_INCIDENTS) {
    const known = state.items[inc.slot];
    if (known && (await exists(known))) continue;
    const created = await jiraJson<{ key: string }>(route`/rest/api/3/issue`, {
      method: "POST",
      body: { fields: { project: { id: project.id }, issuetype: { id: type.id }, summary: inc.summary, description: adf(inc.description) } },
    });
    state.items[inc.slot] = created.body.key;
    console.log(`records: created ${created.body.key} for ${inc.slot}`);
  }
}

interface IssueLink {
  inwardIssue?: { key: string };
  outwardIssue?: { key: string };
}

/** Add each "Relates" link that is not there yet (in either direction). */
export async function seedLinks(keys: Record<string, string>): Promise<number> {
  let added = 0;
  for (const l of DEMO_LINKS) {
    const from = keys[l.from];
    const to = keys[l.to];
    if (!from || !to) continue;
    const issue = await jiraJson<{ fields: { issuelinks?: IssueLink[] } }>(route`/rest/api/3/issue/${from}?fields=issuelinks`);
    const linked = (issue.body.fields.issuelinks ?? []).some((x) => x.inwardIssue?.key === to || x.outwardIssue?.key === to);
    if (linked) continue;
    await jiraJson(route`/rest/api/3/issueLink`, {
      method: "POST",
      body: { type: { name: "Relates" }, outwardIssue: { key: from }, inwardIssue: { key: to } },
    });
    added++;
  }
  return added;
}

export interface Space {
  id: string;
  key: string;
}

/** The Confluence space for the datasheets: found by key, or created. */
export async function findOrCreateSpace(key: string = spaceKey()): Promise<Space> {
  const found = await confluenceJson<{ results: Space[] }>(route`/wiki/api/v2/spaces?keys=${key}`);
  if (found.body.results[0]) return found.body.results[0];
  await confluenceJson(route`/wiki/rest/api/space`, {
    method: "POST",
    body: {
      key,
      name: "Plant Engineering",
      description: { plain: { value: "Equipment datasheets for the plant, kept next to the changes Margin checks.", representation: "plain" } },
    },
  });
  console.log(`records: created Confluence space ${key}`);
  const again = await confluenceJson<{ results: Space[] }>(route`/wiki/api/v2/spaces?keys=${key}`);
  if (!again.body.results[0]) throw new Error(`Confluence space ${key} was created but cannot be read back`);
  return again.body.results[0];
}

interface Page {
  id: string;
  title: string;
  version?: { number: number };
  _links?: { webui?: string; base?: string };
}

export interface UpsertOptions {
  /** Who writes the page (default the app). */
  as?: Actor;
  /** Parent page for a new page; without one it goes at the top of the space. */
  parentId?: string;
  /** Version comment on an update. */
  message?: string;
}

/** Create the page, or update it when the body Margin wrote last differs. Returns the page and its web URL. */
export async function upsertPage(
  space: Space,
  title: string,
  body: string,
  known: { id: string; hash: string } | undefined,
  opts: UpsertOptions = {},
): Promise<{ id: string; hash: string; url: string; changed: boolean; version?: number }> {
  const as = opts.as ?? "app";
  const hash = hashOf(body);
  let page: Page | undefined;
  const byTitle = await confluenceJson<{ results: Page[]; _links?: { base?: string } }>(
    route`/wiki/api/v2/pages?space-id=${space.id}&title=${title}&status=current`,
    { as },
  );
  page = byTitle.body.results[0];
  const base = byTitle.body._links?.base ?? "";
  if (!page) {
    const created = await confluenceJson<Page>(route`/wiki/api/v2/pages`, {
      method: "POST",
      as,
      body: {
        spaceId: space.id,
        status: "current",
        title,
        ...(opts.parentId ? { parentId: opts.parentId } : {}),
        body: { representation: "storage", value: body },
      },
    });
    page = created.body;
    console.log(`records: created page ${page.id} "${title}" as ${as}`);
    return { id: page.id, hash, url: `${page._links?.base ?? base}${page._links?.webui ?? ""}`, changed: true, version: 1 };
  }
  if (known?.id === page.id && known.hash === hash) {
    return { id: page.id, hash, url: `${base}${page._links?.webui ?? ""}`, changed: false };
  }
  const full = await confluenceJson<Page>(route`/wiki/api/v2/pages/${page.id}`, { as });
  const version = (full.body.version?.number ?? 1) + 1;
  await confluenceJson(route`/wiki/api/v2/pages/${page.id}`, {
    method: "PUT",
    as,
    body: {
      id: page.id,
      status: "current",
      title,
      body: { representation: "storage", value: body },
      version: { number: version, message: opts.message ?? "Updated from the plant register by Margin" },
    },
  });
  console.log(`records: updated page ${page.id} "${title}" as ${as}`);
  return { id: page.id, hash, url: `${base}${page._links?.webui ?? ""}`, changed: true, version };
}

/** Link a work item to its datasheet page (keyed by a stable globalId, so re-running updates instead of adding). */
export async function linkDatasheet(issueKey: string, page: { id: string; url: string }, title: string): Promise<void> {
  await jiraJson(route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: "POST",
    body: {
      globalId: `margin-datasheet-page-${page.id}`,
      relationship: "datasheet",
      object: { url: page.url, title },
    },
  });
}

/** One datasheet page per tag, each listing and linked from the work items on that equipment. */
export async function seedDatasheets(state: RecordsState, keys: Record<string, string>): Promise<void> {
  const space = await findOrCreateSpace(state.spaceKey ?? spaceKey());
  state.spaceKey = space.key;
  const server = await jiraJson<{ baseUrl: string }>(route`/rest/api/3/serverInfo`);
  const changeTags = Object.fromEntries(DEMO_CHANGES.map((d) => [d.slot, String(d.change["assetTag"])]));
  const summaries = Object.fromEntries([...DEMO_CHANGES, ...DEMO_INCIDENTS].map((d) => [d.slot, d.summary]));
  const plant = await getPlant();
  for (const tag of DATASHEET_TAGS) {
    const eq = plant.find((e) => e.tag === tag);
    if (!eq) continue;
    const slots = slotsForTag(tag, changeTags).filter((s) => keys[s]);
    const items = slots.map((s) => ({ key: keys[s]!, url: `${server.body.baseUrl}/browse/${keys[s]}`, summary: summaries[s] ?? "" }));
    const title = datasheetTitle(eq);
    const page = await upsertPage(space, title, datasheetBody(eq, items), state.pages[tag]);
    state.pages[tag] = { id: page.id, hash: page.hash };
    for (const it of items) await linkDatasheet(it.key, page, title);
  }
}

/** Seed everything, recording what exists in the project property. Never throws. */
export async function seedRecords(project: Project, changeKeys: Record<string, string>): Promise<void> {
  let state: RecordsState;
  try {
    state = await readState(project.key);
  } catch (e) {
    console.error(`records: could not read ${RECORDS_PROPERTY}: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const save = () =>
    jiraJson(route`/rest/api/3/project/${project.key}/properties/${RECORDS_PROPERTY}`, { method: "PUT", body: state }).catch((e: unknown) =>
      console.error(`records: could not save ${RECORDS_PROPERTY}: ${e instanceof Error ? e.message : String(e)}`),
    );
  const step = async (what: string, f: () => Promise<unknown>) => {
    try {
      const r = await f();
      console.log(`records: ${what} done${typeof r === "number" ? ` (${r} added)` : ""}`);
    } catch (e) {
      console.error(`records: ${what} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  await step("incidents", () => seedIncidents(project, state));
  await save();
  const keys = { ...changeKeys, ...state.items };
  await step("links", () => seedLinks(keys));
  await step("datasheets", () => seedDatasheets(state, keys));
  await save();
}
