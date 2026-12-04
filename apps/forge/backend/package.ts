/**
 * Writes the MOC package for a work item to Confluence (core/package.ts
 * builds it) and links it from the item. Used by the panel button and by the
 * `draft_moc_package` action (Rovo and MCP).
 *
 * Steps: read the change as the user (so only someone who may see the item
 * can write its package), run and record the check (surface "moc-package",
 * so the page cites its own verdict record), read the verdict history and the
 * Teamwork Graph equipment history, build the page, create or update it in
 * the plant space, and add or refresh the work item's remote link.
 *
 * Idempotent: one page per work item, found by its title and updated in place
 * (a new Confluence version, never a second page), and one remote link keyed
 * by a stable globalId, which Jira updates instead of adding.
 */

import { route } from "@forge/api";
import { checkAndRecordRaw } from "./check.ts";
import type { EquipmentHistory } from "./core/graph.ts";
import type { Actor as Who, VerdictRecord } from "./core/history.ts";
import { packageBody, packageTitle } from "./core/package.ts";
import { equipmentHistory } from "./graph.ts";
import { getPlant } from "./plantSource.ts";
import { type Actor, JiraError, confluenceJson, jiraJson, readChangeProperty } from "./jira.ts";
import { type Space, findOrCreateSpace, upsertPage } from "./records.ts";
import { listRecords, savePackageRef } from "./store.ts";

/** Parent page for every package in the plant space, so they sit together in the page tree. */
export const PACKAGES_PARENT_TITLE = "MOC packages";

const PARENT_BODY =
  "<p>One page per plant change: the review record Margin writes from its deterministic checks, with the verdict, the arithmetic, the equipment history, the hash trail and the sign-off table. Write or refresh a package from the Margin panel on the work item.</p>";

export function packageLinkId(issueKey: string): string {
  return `margin-moc-package-${issueKey}`;
}

export interface PackageResult {
  issueKey: string;
  title: string;
  url: string;
  pageId: string;
  /** "created" on the first write, "updated" after (a new version of the same page). */
  outcome: "created" | "updated" | "unchanged";
  version?: number;
  /** ISO instant of the run the page was written from. */
  at: string;
  /** Who Confluence recorded as the writer: the person, or the app when Confluence refused the person. */
  wroteAs: Actor;
  /** Why the page was written as the app, when it was. */
  fallbackReason?: string;
  verdict: string;
  allowedOnApproval: boolean;
  recordId: string;
  /** Problems that did not stop the page (history, graph, link), in plain words. */
  warnings: string[];
}

interface IssueInfo {
  id: string;
  key: string;
  fields: { summary?: string; project?: { id?: string } };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * True when Confluence or Jira refused the person (no permission, the space or
 * page hidden from them, or no consent for this app yet), as opposed to a bad
 * request or an outage, which must not be retried as the app.
 */
export function refusedAsUser(err: unknown): boolean {
  if (err instanceof JiraError) return err.status === 401 || err.status === 403 || err.status === 404;
  const e = err as { name?: unknown; message?: unknown } | undefined;
  return /auth|consent/i.test(`${String(e?.name ?? "")} ${String(e?.message ?? "")}`);
}

/**
 * Run `f` as the user; if the person is refused, run it again as the app.
 *
 * Why the user first: the page history and the link then name the person who
 * produced the package, and Confluence's own space and page permissions
 * decide, as they would for a page typed by hand.
 *
 * Why the app is an acceptable fallback: the plant space is created by the
 * app at setup, and a site may not have given every engineer write access to
 * it. Nothing the person supplies goes onto the page except what they could
 * already read on the work item (read as them before anything is written),
 * and every value is computed by the app, so writing it as the app grants no
 * one a way to put their own words or numbers into Confluence. The result,
 * and the panel, say when this happened.
 */
export async function asUserThenApp<T>(what: string, f: (as: Actor) => Promise<T>): Promise<{ value: T; as: Actor; reason?: string }> {
  try {
    return { value: await f("user"), as: "user" };
  } catch (err) {
    if (!refusedAsUser(err)) throw err;
    const reason = message(err);
    console.log(`package: ${what} refused as the user (${reason.slice(0, 200)}); writing as the app`);
    return { value: await f("app"), as: "app", reason };
  }
}

/** The equipment history, or why it could not be read. Never throws. */
async function graphFor(cloudId: string | undefined, issue: IssueInfo, tag: string | undefined): Promise<{ history?: EquipmentHistory; error?: string }> {
  if (!cloudId) return { error: "the call did not say which site it came from, so the graph could not be asked" };
  try {
    return { history: await equipmentHistory({ cloudId, issueId: issue.id, issueKey: issue.key, projectId: issue.fields.project?.id }, tag) };
  } catch (err) {
    return { error: message(err) };
  }
}

/** The "MOC packages" parent page: found by title (left as it is) or created as the app. Never throws. */
async function packagesParent(space: Space): Promise<string | undefined> {
  try {
    const found = await confluenceJson<{ results: { id: string }[] }>(
      route`/wiki/api/v2/pages?space-id=${space.id}&title=${PACKAGES_PARENT_TITLE}&status=current`,
    );
    if (found.body.results[0]) return found.body.results[0].id;
    return (await upsertPage(space, PACKAGES_PARENT_TITLE, PARENT_BODY, undefined)).id;
  } catch (err) {
    console.error(`package: could not find or create "${PACKAGES_PARENT_TITLE}": ${message(err)}`);
    return undefined;
  }
}

interface LinkObject {
  url: string;
  title: string;
  summary: string;
}

/**
 * Add the work item's link to its package, or refresh it, only when it is
 * missing or says something else. Writing a link changes the work item, and
 * Jira then reloads the item view (the panel included, which loses what it was
 * showing), so a rewrite of the same page with the same verdict leaves the
 * item alone.
 */
export async function ensureLink(issueKey: string, object: LinkObject): Promise<"added" | "updated" | "unchanged"> {
  const globalId = packageLinkId(issueKey);
  let have: { object?: Partial<LinkObject> } | undefined;
  try {
    have = (await jiraJson<{ object?: Partial<LinkObject> }>(route`/rest/api/3/issue/${issueKey}/remotelink?globalId=${globalId}`, { as: "user" })).body;
  } catch (err) {
    if (!(err instanceof JiraError && err.status === 404)) throw err;
  }
  const o = have?.object;
  if (o && o.url === object.url && o.title === object.title && o.summary === object.summary) return "unchanged";
  await asUserThenApp("link", (as) =>
    jiraJson(route`/rest/api/3/issue/${issueKey}/remotelink`, {
      method: "POST",
      as,
      body: { globalId, relationship: "MOC package", object },
    }),
  );
  return o ? "updated" : "added";
}

export interface WriteContext {
  /** The person asking. */
  who: Who;
  /** Site id, for the Teamwork Graph. */
  cloudId?: string;
}

/** Write (or rewrite) the MOC package for one work item. Throws when the page cannot be written at all. */
export async function writePackage(issueKey: string, ctx: WriteContext): Promise<PackageResult> {
  const warnings: string[] = [];
  // Read as the user first: someone who cannot see the item gets Jira's refusal here, before anything is written.
  const raw = await readChangeProperty(issueKey, "user");
  const issue = (await jiraJson<IssueInfo>(route`/rest/api/3/issue/${issueKey}?fields=summary,project`, { as: "user" })).body;
  const server = await jiraJson<{ baseUrl: string }>(route`/rest/api/3/serverInfo`);

  const run = await checkAndRecordRaw(issue.key, raw, { surface: "moc-package", who: ctx.who });
  if (run.recordError) warnings.push(`This run could not be stored in the verdict history: ${run.recordError}`);
  let history: VerdictRecord[];
  try {
    history = await listRecords(issue.key);
  } catch (err) {
    history = [];
    warnings.push(`The verdict history could not be read: ${message(err)}`);
  }
  if (!history.some((r) => r.id === run.record.id)) history = [run.record, ...history];

  const tag = run.assessment.assetTag !== "?" ? run.assessment.assetTag : undefined;
  const graph = await graphFor(ctx.cloudId, issue, tag);
  if (graph.error) warnings.push(`The equipment history could not be read: ${graph.error}`);
  else if (graph.history?.failed.length) warnings.push(`Part of the equipment history could not be read: ${graph.history.failed.map((f) => f.query).join(", ")}`);

  const title = packageTitle(issue.key);
  const body = packageBody({
    issue: { key: issue.key, url: `${server.body.baseUrl}/browse/${issue.key}`, summary: issue.fields.summary },
    raw,
    equipment: (await getPlant()).find((e) => e.tag === tag),
    assessment: run.assessment,
    record: run.record,
    history,
    graph,
    requestedBy: ctx.who,
  });

  const space = await findOrCreateSpace();
  const parentId = await packagesParent(space);
  const page = await asUserThenApp("page", (as) =>
    upsertPage(space, title, body, undefined, {
      as,
      parentId,
      message: `Margin: ${run.assessment.status}, verdict record ${run.record.id}`,
    }),
  );

  try {
    await ensureLink(issue.key, { url: page.value.url, title, summary: `${run.assessment.status}: ${run.assessment.headline}` });
  } catch (err) {
    warnings.push(`The page was written but the link on ${issue.key} could not be added: ${message(err)}`);
  }

  try {
    await savePackageRef(issue.key, {
      url: page.value.url,
      title,
      pageId: page.value.id,
      at: run.record.at,
      wroteAs: page.as,
      verdict: run.assessment.status,
      recordId: run.record.id,
      ...(page.value.version !== undefined ? { version: page.value.version } : {}),
      warnings,
    });
  } catch (err) {
    warnings.push(`The panel could not store where the page is: ${message(err)}`);
  }

  const outcome = !page.value.changed ? "unchanged" : page.value.version === 1 ? "created" : "updated";
  console.log(`package ${issue.key}: ${outcome} page ${page.value.id} as ${page.as} (${run.assessment.status})`);
  return {
    issueKey: issue.key,
    title,
    url: page.value.url,
    pageId: page.value.id,
    outcome,
    version: page.value.version,
    at: run.record.at,
    wroteAs: page.as,
    ...(page.reason ? { fallbackReason: page.reason } : {}),
    verdict: run.assessment.status,
    allowedOnApproval: run.assessment.allowed,
    recordId: run.record.id,
    warnings,
  };
}
