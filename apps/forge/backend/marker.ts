/**
 * How Margin knows what it made, so it never takes over or deletes anything
 * else on a site that was busy before Margin arrived.
 *
 * - `margin.setup` on a project: set by setup on the project it created (and
 *   on one an earlier version seeded, found by its `margin.demo` property).
 *   A project without it is someone else's, even when its key is MOC.
 * - `margin.sample` on a work item: set by setup on every sample item it
 *   creates or reuses. "Remove sample data" deletes an item only when this
 *   marker names the slot setup recorded it under.
 *
 * Both are Jira entity properties, so they survive an uninstall the way the
 * project and its items do. The last setup run's outcome is kept in app
 * storage for the admin page.
 */

import { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { JiraError, jiraJson } from "./jira.ts";

export const SETUP_PROPERTY = "margin.setup";
export const SAMPLE_PROPERTY = "margin.sample";
/** Slot → key of the demo changes (written by setup since the first version). */
export const DEMO_PROPERTY = "margin.demo";

export interface SetupMarker {
  by: "margin";
  /** True when Margin created the project itself. */
  createdProject?: boolean;
  /** Found by the margin.demo property an earlier version left, not by this marker. */
  legacy?: boolean;
  /** When "Remove sample data" ran; setup then seeds nothing until "Re-create sample data". */
  sampleRemoved?: string;
  removedBy?: string;
  at?: string;
}

export interface SampleMarker {
  slot: string;
  project: string;
}

async function readProjectProperty<T>(projectKey: string, name: string): Promise<T | undefined> {
  try {
    return (await jiraJson<{ value?: T }>(route`/rest/api/3/project/${projectKey}/properties/${name}`)).body.value;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return undefined;
    throw e;
  }
}

/**
 * Margin's marker on a project, or undefined when the project is not Margin's.
 * A project the app may not read the properties of (403) is not Margin's either:
 * setup leaves it alone rather than guess.
 */
export async function readSetupMarker(projectKey: string): Promise<SetupMarker | undefined> {
  try {
    const marker = await readProjectProperty<SetupMarker>(projectKey, SETUP_PROPERTY);
    if (marker?.by === "margin") return marker;
    const demo = await readProjectProperty<Record<string, string>>(projectKey, DEMO_PROPERTY);
    return demo ? { by: "margin", legacy: true } : undefined;
  } catch (e) {
    if (e instanceof JiraError && e.status === 403) return undefined;
    throw e;
  }
}

export async function writeSetupMarker(projectKey: string, marker: SetupMarker): Promise<void> {
  const { legacy: _legacy, ...value } = marker;
  await jiraJson(route`/rest/api/3/project/${projectKey}/properties/${SETUP_PROPERTY}`, { method: "PUT", body: value });
}

/** Mark a work item as one of setup's sample items. */
export async function markSample(issueKey: string, slot: string, projectKey: string): Promise<void> {
  await jiraJson(route`/rest/api/3/issue/${issueKey}/properties/${SAMPLE_PROPERTY}`, {
    method: "PUT",
    body: { slot, project: projectKey } satisfies SampleMarker,
  });
}

/** What the last setup run did, for the admin page. */
export interface SetupStatus {
  at: string;
  /** Still running (the queue consumer has up to 300 s). */
  running?: boolean;
  projectKey?: string;
  /** Lines a person should read: a key that was taken, the sample left out, and so on. */
  notes: string[];
  failed: string[];
  seconds?: number;
}

export const SETUP_STATUS_STORE = "margin:setup-status";

/** Never throws: the status is for people, and setup must not fail over it. */
export async function saveSetupStatus(status: SetupStatus): Promise<void> {
  try {
    await kvs.set(SETUP_STATUS_STORE, status);
  } catch (e) {
    console.error(`setup: could not save the setup status: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function readSetupStatus(): Promise<SetupStatus | undefined> {
  return kvs.get<SetupStatus>(SETUP_STATUS_STORE);
}
