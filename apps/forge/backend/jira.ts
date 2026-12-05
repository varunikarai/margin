/**
 * The few Jira REST calls the app makes. Kept in one place so tests can mock
 * them and so every call states whether it runs as the app or as the user.
 */

import api, { route } from "@forge/api";
import { CHANGE_PROPERTY } from "./core/change.ts";

export type Actor = "app" | "user";

function requester(actor: Actor) {
  return actor === "app" ? api.asApp() : api.asUser();
}

export class JiraError extends Error {
  override name = "JiraError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Read the proposed change stored on a work item. Returns undefined when the
 * item has no change recorded (HTTP 404 on the property).
 */
export async function readChangeProperty(issueKey: string, actor: Actor): Promise<unknown> {
  const res = await requester(actor).requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${CHANGE_PROPERTY}`,
    { headers: { Accept: "application/json" } },
  );
  if (res.status === 404) return undefined;
  if (!res.ok) throw new JiraError(`could not read ${issueKey} (HTTP ${res.status})`, res.status);
  const body = (await res.json()) as { value?: unknown };
  return body.value;
}

export async function writeChangeProperty(issueKey: string, value: unknown, actor: Actor): Promise<void> {
  const res = await requester(actor).requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${CHANGE_PROPERTY}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(value),
    },
  );
  if (!res.ok) throw new JiraError(`could not write ${CHANGE_PROPERTY} on ${issueKey} (HTTP ${res.status})`, res.status);
}

/** Request options for jiraJson and confluenceJson. `as` defaults to the app. */
export interface JsonInit {
  method?: string;
  body?: unknown;
  as?: Actor;
  /** Statuses that also count as success, e.g. 303 for an endpoint that answers with an async task. */
  accept?: number[];
}

/** GET/POST helper: JSON in, JSON out, errors carry the body. Runs as the app unless `as: "user"`. */
export async function jiraJson<T>(path: ReturnType<typeof route>, init: JsonInit = {}): Promise<{ status: number; body: T }> {
  const res = await requester(init.as ?? "app").requestJira(path, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok && !init.accept?.includes(res.status)) {
    throw new JiraError(`${init.method ?? "GET"} ${path.value} → HTTP ${res.status}: ${text.slice(0, 500)}`, res.status);
  }
  return { status: res.status, body: body as T };
}

/** Same as jiraJson, for Confluence REST. Needs the app installed in Confluence on the site. */
export async function confluenceJson<T>(path: ReturnType<typeof route>, init: JsonInit = {}): Promise<{ status: number; body: T }> {
  const res = await requester(init.as ?? "app").requestConfluence(path, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) {
    throw new JiraError(`${init.method ?? "GET"} ${path.value} → HTTP ${res.status}: ${text.slice(0, 500)}`, res.status);
  }
  return { status: res.status, body: body as T };
}
