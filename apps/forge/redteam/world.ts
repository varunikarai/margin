/**
 * An in-memory Jira site and Forge storage for the red-team suite.
 *
 * Only the platform is faked: `@forge/api` (Jira REST), `@forge/kvs` and the
 * plant source. Every Margin module above that (jira.ts, appStore.ts, store.ts,
 * check.ts, the validators and the tool handlers) runs as deployed, so an
 * attack reaches the same code it would reach on a site.
 *
 * Issue properties (`/rest/api/3/issue/<key>/properties/<name>`) are what any
 * person with edit rights on a work item can write. App properties
 * (`/rest/forge/1/app/properties/<key>`) only the app can write. The fake keeps
 * them apart, as Jira does, so a forged record in the wrong store is tested.
 */

import type { Equipment } from "@margin/engine";
import plantJson from "../../../demo-plant/plant.json" with { type: "json" };

export interface Issue {
  summary?: string;
  description?: string;
  comments?: string[];
  /** Jira status name; "Draft" when not set. */
  status?: string;
  /** Every status change, oldest first, as Jira's changelog keeps it. */
  moves?: { created: string; to: string }[];
  /** Issue properties by name, `margin.change` among them. */
  properties: Record<string, unknown>;
}

export interface World {
  issues: Map<string, Issue>;
  appProps: Map<string, unknown>;
  kvs: Map<string, unknown>;
  plant: Equipment[];
  /** Every Jira path requested, in order. */
  requests: string[];
  /** When set, every Jira request answers with this HTTP status. */
  outage?: number;
  /** When set, writes to app properties (the verdict history) fail with this status. */
  historyWriteFails?: number;
  /** When set, reading a work item (not its properties) fails with this status. */
  issueReadFails?: number;
  /** Statuses in Jira's Done category: the open-items search leaves them out. */
  doneStatuses: Set<string>;
}

export function demoPlant(): Equipment[] {
  return structuredClone((plantJson as unknown as { items: Equipment[] }).items);
}

export const world: World = { issues: new Map(), appProps: new Map(), kvs: new Map(), plant: demoPlant(), requests: [], doneStatuses: new Set(["Closed", "Rejected"]) };

export function resetWorld(): void {
  world.issues = new Map();
  world.appProps = new Map();
  world.kvs = new Map();
  world.plant = demoPlant();
  world.requests = [];
  world.doneStatuses = new Set(["Closed", "Rejected"]);
  delete world.outage;
  delete world.historyWriteFails;
  delete world.issueReadFails;
}

/** A work item with this change on it (and any other fields the case plants). */
export function putIssue(key: string, change: unknown, extra: Partial<Omit<Issue, "properties">> & { properties?: Record<string, unknown> } = {}): void {
  const properties: Record<string, unknown> = { ...(extra.properties ?? {}) };
  if (change !== undefined) properties["margin.change"] = change;
  world.issues.set(key, { summary: extra.summary, description: extra.description, comments: extra.comments, properties });
}

/** Move a work item to a status, as Jira does once every validator allowed the transition. */
export function setStatus(key: string, status: string): void {
  const issue = world.issues.get(key);
  if (!issue) throw new Error(`no work item ${key}`);
  issue.status = status;
  (issue.moves ??= []).push({ created: new Date().toISOString(), to: status });
}

/** Overwrite the change on a work item, as a person with edit rights can over REST. */
export function editChange(key: string, change: unknown): void {
  const issue = world.issues.get(key);
  if (!issue) throw new Error(`no work item ${key}`);
  issue.properties["margin.change"] = change;
}

function respond(status: number, body?: unknown) {
  const text = body === undefined ? "" : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => (text ? JSON.parse(text) : undefined),
    text: async () => text,
  };
}

/** One Jira REST call against the in-memory site. `path` is the route's encoded value. */
export async function requestJira(path: string, init: { method?: string; body?: string } = {}) {
  world.requests.push(path);
  if (world.outage) return respond(world.outage, { errorMessages: ["outage"] });
  const method = (init.method ?? "GET").toUpperCase();
  const [pathname] = path.split("?");
  const parts = pathname!.split("/").map((p) => decodeURIComponent(p));

  // /rest/api/3/search/jql: the open items of one project with the property asked for, as projectItems reads them
  if (pathname === "/rest/api/3/search/jql") {
    const q = new URLSearchParams(path.slice(path.indexOf("?")));
    const project = /project = "([A-Z]+)"/.exec(q.get("jql") ?? "")?.[1];
    const name = q.get("properties") ?? "";
    const issues = [...world.issues].filter(([key, i]) => key.startsWith(`${project}-`) && !world.doneStatuses.has(i.status ?? "Draft")).map(([key, i]) => ({
      key,
      fields: { summary: i.summary ?? "", status: { name: i.status ?? "Draft", statusCategory: { key: i.status && i.status !== "Draft" ? "indeterminate" : "new" } } },
      properties: name in i.properties ? { [name]: i.properties[name] } : {},
    }));
    return respond(200, { issues, isLast: true });
  }

  // /rest/api/3/issue/<key>/properties/<name>
  if (parts[1] === "rest" && parts[2] === "api" && parts[4] === "issue") {
    const issue = world.issues.get(parts[5]!);
    if (!issue) return respond(404, { errorMessages: ["Issue does not exist or you do not have permission to see it."] });
    if (parts[6] === "properties" && parts[7]) {
      if (method === "PUT") {
        issue.properties[parts[7]] = JSON.parse(init.body ?? "null");
        return respond(200);
      }
      if (!(parts[7] in issue.properties)) return respond(404);
      return respond(200, { key: parts[7], value: issue.properties[parts[7]] });
    }
    if (parts.length === 6) {
      if (world.issueReadFails) return respond(world.issueReadFails, { errorMessages: ["read refused"] });
      return respond(200, {
        key: parts[5],
        fields: {
          summary: issue.summary,
          description: issue.description,
          status: { name: issue.status ?? "Draft" },
          comment: { comments: (issue.comments ?? []).map((body) => ({ body })) },
        },
      });
    }
    if (parts[6] === "changelog") {
      // One entry a page, so a reader that stops at the first page is caught.
      const startAt = Number(new URLSearchParams(path.split("?")[1]).get("startAt") ?? 0);
      const moves = issue.moves ?? [];
      const values = moves.slice(startAt, startAt + 1).map((m) => ({ created: m.created, items: [{ field: "labels", toString: "Implemented (PSSR)" }, { field: "status", toString: m.to }] }));
      return respond(200, { startAt, values, isLast: startAt + 1 >= moves.length });
    }
    if (parts[6] === "comment") return respond(200, { comments: (issue.comments ?? []).map((body) => ({ body })) });
  }

  // /rest/forge/1/app/properties[/<key>]
  if (parts[1] === "rest" && parts[2] === "forge" && parts[4] === "app" && parts[5] === "properties") {
    const key = parts[6];
    if (!key) return respond(200, { keys: [...world.appProps.keys()].map((k) => ({ key: k })) });
    if (method === "PUT") {
      if (world.historyWriteFails) return respond(world.historyWriteFails, { errorMessages: ["write refused"] });
      // Jira hands the value back as the JSON text it was given.
      world.appProps.set(key, init.body ?? "null");
      return respond(200);
    }
    if (method === "DELETE") {
      if (!world.appProps.delete(key)) return respond(404);
      return respond(204);
    }
    if (!world.appProps.has(key)) return respond(404);
    return respond(200, { key, value: world.appProps.get(key) });
  }

  return respond(404, { errorMessages: [`not faked: ${method} ${path}`] });
}

const requester = {
  requestJira: (path: { value: string } | string, init?: { method?: string; body?: string }) =>
    requestJira(typeof path === "string" ? path : path.value, init),
  requestConfluence: async () => respond(503, { message: "Confluence is not faked" }),
};

/** Stands in for `@forge/api`'s default export. */
export const fakeApi = { asApp: () => requester, asUser: () => requester };

/** Stands in for `@forge/kvs`. */
export const fakeKvs = {
  get: async (k: string) => structuredClone(world.kvs.get(k)),
  set: async (k: string, v: unknown) => void world.kvs.set(k, structuredClone(v)),
  delete: async (k: string) => void world.kvs.delete(k),
  entity: () => ({
    get: async () => undefined,
    query: () => {
      const q = { index: () => q, sort: () => q, limit: () => q, where: () => q, getMany: async () => ({ results: [] }) };
      return q;
    },
  }),
};
