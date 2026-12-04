/**
 * Reads a work item's equipment history from the Teamwork Graph API, as the
 * user viewing it (Teamwork Graph calls always run as the user, so the graph
 * only returns what that person may see). backend/core/graph.ts shapes it.
 */

import api from "@forge/api";
import { appId } from "./app.ts";
import {
  CUSTOM_QUERY,
  type CustomQueryData,
  type EquipmentHistory,
  type GraphAnswers,
  type GraphResponse,
  MAX_SPACE_PAGES,
  type PersistedName,
  SPACE_QUERY,
  type SpaceQueryData,
  issueAri,
  queryKey,
  shapeHistory,
  spaceAri,
  unregistered,
} from "./core/graph.ts";

/** One GraphQL call. A transport failure becomes an error answer, never a throw. */
export async function requestGraph<T>(query: string, variables: Record<string, unknown>): Promise<GraphResponse<T>> {
  try {
    const res = await api.asUser().requestTeamworkGraph(query, variables);
    const text = await res.text();
    if (!res.ok) return { errors: [{ message: `Teamwork Graph answered HTTP ${res.status}: ${text.slice(0, 200)}` }] };
    return JSON.parse(text) as GraphResponse<T>;
  } catch (err) {
    return { errors: [{ message: `Teamwork Graph could not be reached: ${err instanceof Error ? err.message : String(err)}` }] };
  }
}

async function persisted(name: PersistedName, id: string): Promise<GraphResponse<CustomQueryData>> {
  const app = appId();
  const key = queryKey(app, name);
  if (!key) return unregistered(app);
  return requestGraph<CustomQueryData>(CUSTOM_QUERY, { key, params: { id } });
}

/** Read the space 25 items at a time, up to MAX_SPACE_PAGES pages. */
async function spaceItems(space: string): Promise<GraphResponse<SpaceQueryData>[]> {
  const out: GraphResponse<SpaceQueryData>[] = [];
  let after: string | null = null;
  for (let i = 0; i < MAX_SPACE_PAGES; i++) {
    const r: GraphResponse<SpaceQueryData> = await requestGraph<SpaceQueryData>(SPACE_QUERY, { space, after });
    out.push(r);
    const info = r.data?.jiraSpaceWorkItems?.pageInfo;
    if (!info?.hasNextPage || !info.endCursor) break;
    after = info.endCursor;
  }
  return out;
}

export interface Where {
  cloudId: string;
  issueId: string;
  issueKey: string;
  projectId?: string;
}

/** The equipment history of `tag`, seen from one work item. */
export async function equipmentHistory(where: Where, tag: string | undefined): Promise<EquipmentHistory> {
  const id = issueAri(where.cloudId, where.issueId);
  const [linkedOut, linkedIn, pages, remoteLinks, space] = await Promise.all([
    persisted("linkedOut", id),
    persisted("linkedIn", id),
    persisted("pages", id),
    persisted("remoteLinks", id),
    tag && where.projectId ? spaceItems(spaceAri(where.cloudId, where.projectId)) : Promise.resolve(undefined),
  ]);
  const answers: GraphAnswers = { linkedOut, linkedIn, pages, remoteLinks, ...(space ? { space } : {}) };
  return shapeHistory(where.issueKey, tag, answers);
}
