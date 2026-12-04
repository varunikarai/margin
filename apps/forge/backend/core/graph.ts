/**
 * Equipment history from the Teamwork Graph: the queries Margin runs and the
 * pure code that turns their answers into what the panel shows.
 *
 * Nothing here calls the network (see backend/graph.ts) and nothing is
 * inferred by a model: an item belongs to the history because the graph links
 * it to this work item, or because its summary names the equipment tag.
 */

/**
 * Persisted Cypher queries. The Cypher is kept here so it can be registered
 * again; the app sends only the query key (see docs/TEAMWORK-GRAPH.md).
 */
export const CYPHER = {
  linkedOut: "MATCH (i:JiraWorkItem {ari: $id})-[:jira_work_item_links_jira_work_item]->(x:JiraWorkItem) RETURN x",
  linkedIn: "MATCH (x:JiraWorkItem)-[:jira_work_item_links_jira_work_item]->(i:JiraWorkItem {ari: $id}) RETURN x",
  pages: "MATCH (p:ConfluencePage)-[:content_entity_links_entity]->(i:JiraWorkItem {ari: $id}) RETURN p",
  remoteLinks: "MATCH (i:JiraWorkItem {ari: $id})-[:jira_work_item_links_jira_work_item_remote_link]->(x:JiraWorkItemRemoteLink) RETURN x",
} as const;

export type PersistedName = keyof typeof CYPHER;

/**
 * Query keys by app id (the uuid at the end of `ari:cloud:ecosystem::app/…`).
 * A persisted query belongs to the app that registered it, so every app id
 * the code is deployed under registers the four queries and adds its keys here.
 * The keys are the same in every environment of that app.
 */
export const QUERY_KEYS: Readonly<Record<string, Readonly<Record<PersistedName, string>>>> = {
  // The app id in manifest.yml.
  "36fdee43-6895-4bb2-a518-7bd076fcc4b7": {
    linkedOut: "6692ea8d-1289-42bc-85f9-b6e6493e2d5f",
    linkedIn: "f82e790f-05d8-417e-a102-cbfb11ab25b3",
    pages: "a837ed42-e07f-44d7-95e6-4a85ed8d72c3",
    remoteLinks: "6cdb6768-3300-4b07-a118-7abf7220f658",
  },
  // The Marketplace listing app (apps/forge/listing/app.json).
  "15a3aedc-7a3e-4c24-9591-07fd2f2a8a3e": {
    linkedOut: "615dd0d5-129d-4737-a1dd-63422771decd",
    linkedIn: "acba0e05-c250-47b3-9622-6072b4042f58",
    pages: "1f34d834-ae9b-47f0-b5a5-210b941de964",
    remoteLinks: "905da610-572f-4a0b-91ea-19fede316b95",
  },
};

/** The key of one persisted query for this app id, or undefined when it has none. */
export function queryKey(appId: string | undefined, name: PersistedName): string | undefined {
  return appId ? QUERY_KEYS[appId]?.[name] : undefined;
}

/** The answer for a query this app id has no key for: shown as "not registered for this app". */
export function unregistered(appId: string | undefined): GraphResponse<never> {
  return {
    errors: [{ message: `no persisted query key for app ${appId ?? "(unknown)"}`, extensions: { code: "QUERY_NOT_FOUND" } }],
  };
}

const ITEM_FIELDS = "key summary issueType { name } status { name } createdAt webUrl";

/** customQuery for one persisted query; the operation name follows the gateway's `company_operation` rule. */
export const CUSTOM_QUERY = `query margin_equipmentHistory($key: String!, $params: CypherRequestParams) {
  customQuery(queryKey: $key, queryParams: $params, first: 25) {
    edges { node { columns { key value { __typename ... on CypherQueryResultNode { id data {
      __typename
      ... on JiraWorkItem { ${ITEM_FIELDS} }
      ... on ConfluencePage { title webUrl lastUpdatedAt }
      ... on JiraWorkItemRemoteLink { title webUrl relationship }
    } } } } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query: every work item in the space (25 a page), to find the ones naming the tag. */
export const SPACE_QUERY = `query margin_spaceWorkItems($space: ID!, $after: String) {
  jiraSpaceWorkItems(spaceAri: $space, first: 25, after: $after) {
    edges { node { __typename ... on JiraWorkItem { ${ITEM_FIELDS} } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const MAX_SPACE_PAGES = 8;

export function issueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export function spaceAri(cloudId: string, projectId: string): string {
  return `ari:cloud:jira:${cloudId}:project/${projectId}`;
}

export interface GraphError {
  message: string;
  extensions?: { code?: string; classification?: string };
}

export interface GraphResponse<T> {
  data?: T | null;
  errors?: GraphError[];
}

export interface WorkItemNode {
  __typename?: string;
  key?: string;
  summary?: string;
  issueType?: { name?: string } | null;
  status?: { name?: string } | null;
  createdAt?: string;
  webUrl?: string;
}

interface PageNode {
  __typename?: string;
  title?: string;
  webUrl?: string;
  lastUpdatedAt?: string;
  relationship?: string;
}

type DataNode = WorkItemNode & PageNode;

export interface CustomQueryData {
  customQuery?: {
    edges?: { node?: { columns?: { key?: string; value?: { __typename?: string; id?: string; data?: DataNode | null } | null }[] } }[];
    pageInfo?: { hasNextPage?: boolean };
  } | null;
}

export interface SpaceQueryData {
  jiraSpaceWorkItems?: {
    edges?: { node?: WorkItemNode | null }[];
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  } | null;
}

/** Every data node a persisted query returned, in order. */
export function customNodes(data: CustomQueryData | null | undefined): DataNode[] {
  const out: DataNode[] = [];
  for (const e of data?.customQuery?.edges ?? []) {
    for (const c of e.node?.columns ?? []) {
      if (c.value?.data) out.push(c.value.data);
    }
  }
  return out;
}

export function spaceNodes(data: SpaceQueryData | null | undefined): WorkItemNode[] {
  return (data?.jiraSpaceWorkItems?.edges ?? []).map((e) => e.node).filter((n): n is WorkItemNode => Boolean(n && n.key));
}

/** True when the text names the tag as a whole token: "P-101" matches "P-101:" but not "P-1010" or "XP-101". */
export function mentionsTag(text: string | undefined, tag: string): boolean {
  if (!text || !tag) return false;
  const t = tag.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9-])${t}(?![A-Za-z0-9]|-[A-Za-z0-9])`, "i").test(text);
}

/** An incident is a work item of an incident type, or one whose summary says it records an incident. */
export function isIncident(n: WorkItemNode): boolean {
  return /incident/i.test(n.issueType?.name ?? "") || /^\s*incident\b/i.test(n.summary ?? "");
}

/** The date an incident happened, when the summary states it ("Incident 2025-08-14: ..."); else when it was logged. */
export function occurredOn(n: WorkItemNode): string | undefined {
  const m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(n.summary ?? "");
  return m?.[1] ?? n.createdAt?.slice(0, 10);
}

export type Why = "linked" | "names-tag";

export interface HistoryItem {
  key: string;
  summary: string;
  type: string;
  status: string;
  url: string;
  date?: string;
  /** When the item was logged (full timestamp), to order items on the same date. */
  createdAt?: string;
  why: Why[];
}

export interface HistoryPage {
  title: string;
  url: string;
  kind: "confluence-page" | "remote-link";
  relationship?: string;
  updated?: string;
}

export interface EquipmentHistory {
  tag?: string;
  incidents: HistoryItem[];
  changes: HistoryItem[];
  pages: HistoryPage[];
  /** Queries that failed, by name, with the gateway's message. Empty when all answered. */
  failed: { query: string; message: string }[];
  /** True when a query had more results than were read. */
  truncated: boolean;
}

export interface GraphAnswers {
  linkedOut?: GraphResponse<CustomQueryData>;
  linkedIn?: GraphResponse<CustomQueryData>;
  pages?: GraphResponse<CustomQueryData>;
  remoteLinks?: GraphResponse<CustomQueryData>;
  /** One response per page read of the curated space query. */
  space?: GraphResponse<SpaceQueryData>[];
}

/** A plain-language reason a query gave nothing, from the gateway's error code. */
export function explainError(e: GraphError): string {
  switch (e.extensions?.code) {
    case "QUERY_NOT_FOUND":
      return "the graph query is not registered for this app (or was registered less than a minute ago)";
    case "NOT_OWNER":
      return "the graph query belongs to a different app";
    case "QUERY_NOT_ACTIVE":
      return "the graph query has been deactivated";
    default:
      return e.message;
  }
}

function errorsOf(name: string, r: GraphResponse<unknown> | undefined): { query: string; message: string }[] {
  if (!r) return [{ query: name, message: "no answer" }];
  // A partial answer still counts when it carries data; only an answer with no data is a failure.
  if (r.errors?.length && !r.data) return [{ query: name, message: r.errors.map(explainError).join("; ") }];
  if (r.errors?.length && r.data && Object.values(r.data).every((v) => v === null)) {
    return [{ query: name, message: r.errors.map(explainError).join("; ") }];
  }
  return [];
}

function toItem(n: WorkItemNode, why: Why): HistoryItem {
  return {
    key: n.key!,
    summary: n.summary ?? "",
    type: n.issueType?.name ?? "",
    status: n.status?.name ?? "",
    url: n.webUrl ?? "",
    date: occurredOn(n),
    createdAt: n.createdAt,
    why: [why],
  };
}

/** Newest first, then by when logged; ties by key so the order never changes between loads. */
function byDateDesc(a: HistoryItem, b: HistoryItem): number {
  return (
    (b.date ?? "").localeCompare(a.date ?? "") ||
    (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
    a.key.localeCompare(b.key, "en", { numeric: true })
  );
}

/**
 * Shape the graph's answers into the panel's equipment history for `tag`,
 * seen from work item `currentKey` (left out of its own history).
 */
export function shapeHistory(currentKey: string, tag: string | undefined, a: GraphAnswers): EquipmentHistory {
  const items = new Map<string, HistoryItem>();
  const add = (n: WorkItemNode, why: Why) => {
    if (!n.key || n.key === currentKey) return;
    const have = items.get(n.key);
    if (have) {
      if (!have.why.includes(why)) have.why.push(why);
      return;
    }
    items.set(n.key, toItem(n, why));
  };

  for (const r of [a.linkedOut, a.linkedIn]) {
    for (const n of customNodes(r?.data)) if (n.__typename === "JiraWorkItem") add(n, "linked");
  }
  if (tag) {
    for (const r of a.space ?? []) {
      for (const n of spaceNodes(r.data)) if (mentionsTag(n.summary, tag)) add(n, "names-tag");
    }
  }

  const pages = new Map<string, HistoryPage>();
  for (const n of customNodes(a.pages?.data)) {
    if (n.__typename !== "ConfluencePage" || !n.webUrl) continue;
    pages.set(n.webUrl, { title: n.title ?? n.webUrl, url: n.webUrl, kind: "confluence-page", updated: n.lastUpdatedAt?.slice(0, 10) });
  }
  for (const n of customNodes(a.remoteLinks?.data)) {
    if (n.__typename !== "JiraWorkItemRemoteLink" || !n.webUrl) continue;
    const have = pages.get(n.webUrl);
    if (have) {
      have.relationship ??= n.relationship;
      continue;
    }
    pages.set(n.webUrl, { title: n.title ?? n.webUrl, url: n.webUrl, kind: "remote-link", relationship: n.relationship });
  }

  const all = [...items.values()];
  const failed = [
    ...errorsOf("linked work items (out)", a.linkedOut),
    ...errorsOf("linked work items (in)", a.linkedIn),
    ...errorsOf("Confluence pages", a.pages),
    ...errorsOf("remote links", a.remoteLinks),
    ...(tag ? (a.space?.length ? a.space.flatMap((r) => errorsOf("work items in the space", r)) : errorsOf("work items in the space", undefined)) : []),
  ];
  const lastSpace = a.space?.at(-1)?.data?.jiraSpaceWorkItems?.pageInfo;
  const truncated =
    [a.linkedOut, a.linkedIn, a.pages, a.remoteLinks].some((r) => r?.data?.customQuery?.pageInfo?.hasNextPage === true) ||
    lastSpace?.hasNextPage === true;

  const incident = (i: HistoryItem) => isIncident({ summary: i.summary, issueType: { name: i.type } });
  return {
    tag,
    incidents: all.filter(incident).sort(byDateDesc),
    changes: all.filter((i) => !incident(i)).sort(byDateDesc),
    pages: [...pages.values()].sort((x, y) => x.title.localeCompare(y.title)),
    failed,
    truncated,
  };
}
