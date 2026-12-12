/**
 * The work items of the MOC project, for the Plant Explorer and the daily C4
 * clock: one JQL search, paged, with each item's `margin.change` property.
 */

import { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { CHANGE_PROPERTY } from "./core/change.ts";
import type { ExplorerIssue } from "./core/explorer.ts";
import { type Actor, jiraJson, readChangeProperty } from "./jira.ts";

/** The key Margin tries first for its project when MARGIN_PROJECT_KEY is not set. */
export const DEFAULT_PROJECT_KEY = "MOC";
/** App storage: the key setup settled on (MOC, or a fallback when MOC belongs to another project). */
export const PROJECT_KEY_STORE = "margin:project-key";

/** MARGIN_PROJECT_KEY when an admin set it, else undefined. Throws on a value that is not a project key. */
export function explicitProjectKey(): string | undefined {
  const raw = process.env["MARGIN_PROJECT_KEY"];
  if (raw === undefined || raw.trim() === "") return undefined;
  const key = raw.trim();
  // Goes into JQL, so only a real project key is accepted.
  if (!isProjectKey(key)) throw new Error(`MARGIN_PROJECT_KEY is not a Jira project key: ${JSON.stringify(key)}`);
  return key;
}

let warnedStore = false;

/**
 * The key of Margin's project: MARGIN_PROJECT_KEY when set; else the key setup
 * recorded (MOC, or the free key it used because MOC belongs to another
 * project on the site); else MOC. An unreadable store falls back to MOC and
 * logs it once: a tool then refuses the fallback project's keys, it never
 * reads another project.
 */
export async function mocProjectKey(): Promise<string> {
  const explicit = explicitProjectKey();
  if (explicit) return explicit;
  try {
    const stored = await kvs.get<string>(PROJECT_KEY_STORE);
    if (typeof stored === "string" && isProjectKey(stored)) return stored;
  } catch (e) {
    if (!warnedStore) console.error(`project key: could not read ${PROJECT_KEY_STORE}, using ${DEFAULT_PROJECT_KEY}: ${e instanceof Error ? e.message : String(e)}`);
    warnedStore = true;
  }
  return DEFAULT_PROJECT_KEY;
}

/** Record the key setup settled on, for every other part of the app. */
export async function saveProjectKey(key: string): Promise<void> {
  if (!isProjectKey(key)) throw new Error(`not a Jira project key: ${JSON.stringify(key)}`);
  await kvs.set(PROJECT_KEY_STORE, key);
}

/** A Jira project key: the only shape that may be written into a JQL string. */
export function isProjectKey(key: string): boolean {
  return /^[A-Z][A-Z0-9_]{0,254}$/.test(key);
}

/**
 * Why an agent tool refuses a work item key, or null when the key is in the MOC
 * project. Read from the key's prefix alone, with no Jira call, so a key from
 * another project (or a slip of one letter, MOX-1) is refused before anything is
 * read, recorded or written. An issue id (digits only) is refused the same way:
 * it does not say which project it is in.
 */
export async function notMocKey(issueKey: string): Promise<string | null> {
  const project = await mocProjectKey();
  if (issueKey.split("-")[0] === project) return null;
  return `${issueKey} is not a ${project} work item. Margin's tools take ${project} keys only, for example ${project}-3.`;
}

/** At most this many items are read, and the caller says so past it: on the Explorer each item with a change costs a history read, and a resolver has 25 s. */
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

/**
 * Every work item in the project (or only those not in a done status), newest
 * first, with its change property. The Explorer reads as the user; the clock,
 * which has no user, as the app.
 */
export async function projectItems(
  projectKey: string,
  opts: { as?: Actor; openOnly?: boolean; max?: number } = {},
): Promise<{ items: ProjectItem[]; truncated: boolean }> {
  const as = opts.as ?? "user";
  const max = opts.max ?? MAX_ITEMS;
  // Checked again here, where it is written into JQL, not only where it is read.
  if (!isProjectKey(projectKey)) throw new Error(`not a Jira project key: ${JSON.stringify(projectKey)}`);
  const jql = `project = "${projectKey}"${opts.openOnly ? " AND statusCategory != Done" : ""} ORDER BY created DESC`;
  const found: SearchIssue[] = [];
  let token: string | undefined;
  let truncated = false;
  for (;;) {
    const path = token
      ? route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status&properties=${CHANGE_PROPERTY}&maxResults=100&nextPageToken=${token}`
      : route`/rest/api/3/search/jql?jql=${jql}&fields=summary,status&properties=${CHANGE_PROPERTY}&maxResults=100`;
    const { body } = await jiraJson<SearchPage>(path, { as });
    found.push(...(body.issues ?? []));
    const more = !body.isLast && Boolean(body.nextPageToken);
    if (found.length >= max) {
      truncated = found.length > max || more;
      break;
    }
    if (!more) break;
    token = body.nextPageToken;
  }
  const items = await inBatches(found.slice(0, max), async (i) => ({
    issue: {
      key: i.key,
      summary: i.fields?.summary ?? "",
      statusName: i.fields?.status?.name ?? "",
      statusCategory: i.fields?.status?.statusCategory?.key ?? "",
    },
    // A search that ignored `properties=` returns none at all: read the property itself then.
    raw: i.properties ? i.properties[CHANGE_PROPERTY] : await readChangeProperty(i.key, as),
  }));
  return { items, truncated };
}

export async function inBatches<T, R>(xs: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += PARALLEL) out.push(...(await Promise.all(xs.slice(i, i + PARALLEL).map(f))));
  return out;
}
