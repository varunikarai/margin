/**
 * Backend for the Plant Explorer (jira:globalPage): every work item of the MOC
 * project with its change, the verdict computed now, and its approval state.
 *
 * Verdicts go through getPlant() and checkRaw like every other surface, and
 * are never recorded: opening the page writes nothing. The project search and
 * the change properties are read as the viewing user, so a person sees only
 * the items Jira lets them browse.
 */

import { route } from "@forge/api";
import Resolver from "@forge/resolver";
import { CHANGE_PROPERTY } from "./core/change.ts";
import { type ExplorerIssue, type ExplorerRow, countRows, explorerRow } from "./core/explorer.ts";
import { type ApprovalState, approvalState, changeHash, hashOf } from "./core/history.ts";
import { checkRaw } from "./core/run.ts";
import { jiraJson, readChangeProperty } from "./jira.ts";
import { getPlant } from "./plantSource.ts";
import { listRecords } from "./store.ts";

/** Same setting and default as the install trigger (setup.ts): MARGIN_PROJECT_KEY, else MOC. */
export function mocProjectKey(): string {
  const key = (process.env["MARGIN_PROJECT_KEY"] ?? "MOC").trim();
  // Goes into JQL, so only a real project key is accepted.
  if (!/^[A-Z][A-Z0-9_]{0,254}$/.test(key)) throw new Error(`MARGIN_PROJECT_KEY is not a Jira project key: ${JSON.stringify(key)}`);
  return key;
}

/** The page lists at most this many items, and says so past it: each item with a change costs a history read, and a resolver has 25 s. */
export const MAX_ITEMS = 200;
/** History reads in flight at once (each one lists the app's properties). */
const PARALLEL = 8;

interface SearchIssue {
  key: string;
  fields?: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } } };
  /** Present when Jira honoured `properties=`; a requested property that is not set is left out. */
  properties?: Record<string, unknown>;
}

interface SearchPage {
  issues?: SearchIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface ProjectItem {
  issue: ExplorerIssue;
  raw: unknown;
}

/** Every work item in the project, newest first, with its change property. Read as the user. */
export async function projectItems(projectKey: string): Promise<{ items: ProjectItem[]; truncated: boolean }> {
  const jql = `project = "${projectKey}" ORDER BY created DESC`;
  const found: SearchIssue[] = [];
  let token: string | undefined;
  let truncated = false;
  for (;;) {
    const path = token
      ? route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status&properties=${CHANGE_PROPERTY}&maxResults=100&nextPageToken=${token}`
      : route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status&properties=${CHANGE_PROPERTY}&maxResults=100`;
    const { body } = await jiraJson<SearchPage>(path, { as: "user" });
    found.push(...(body.issues ?? []));
    const more = !body.isLast && Boolean(body.nextPageToken);
    if (found.length >= MAX_ITEMS) {
      truncated = found.length > MAX_ITEMS || more;
      break;
    }
    if (!more) break;
    token = body.nextPageToken;
  }
  const items = await inBatches(found.slice(0, MAX_ITEMS), async (i) => ({
    issue: {
      key: i.key,
      summary: i.fields?.summary ?? "",
      statusName: i.fields?.status?.name ?? "",
      statusCategory: i.fields?.status?.statusCategory?.key ?? "",
    },
    // A search that ignored `properties=` returns none at all: read the property itself then.
    raw: i.properties ? i.properties[CHANGE_PROPERTY] : await readChangeProperty(i.key, "user"),
  }));
  return { items, truncated };
}

async function inBatches<T, R>(xs: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += PARALLEL) out.push(...(await Promise.all(xs.slice(i, i + PARALLEL).map(f))));
  return out;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The whole page in one call. Computes every verdict; records none. */
export async function getExplorer(now?: Date) {
  const project = mocProjectKey();
  const plant = await getPlant();
  const plantHash = hashOf(plant);
  const { items, truncated } = await projectItems(project);
  let historyFailures = 0;
  const rows: ExplorerRow[] = await inBatches(items, async ({ issue, raw }) => {
    if (raw === undefined) return explorerRow(issue, raw, null, undefined);
    const assessment = checkRaw(issue.key, raw, plant, now);
    let state: ApprovalState | undefined;
    try {
      state = approvalState(await listRecords(issue.key), changeHash(raw), plantHash);
    } catch (err) {
      historyFailures++;
      console.error(`explorer ${issue.key}: could not read the history: ${message(err)}`);
    }
    return explorerRow(issue, raw, assessment, state);
  });
  const warnings: string[] = [];
  if (truncated) warnings.push(`Only the newest ${MAX_ITEMS} work items in ${project} are listed.`);
  if (historyFailures) {
    warnings.push(`The verdict history of ${historyFailures} item${historyFailures === 1 ? "" : "s"} could not be read, so their approval state shows as unknown.`);
  }
  return { project, rows, counts: countRows(rows), warnings, computedAt: (now ?? new Date()).toISOString() };
}

const resolver = new Resolver();

resolver.define("getExplorer", async () =>
  getExplorer().catch((err: unknown) => {
    console.error(`explorer: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The plant explorer could not load: ${message(err)}` };
  }),
);

export const handler = resolver.getDefinitions();
