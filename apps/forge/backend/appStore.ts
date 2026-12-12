/**
 * A store that both of the app's installations on a site can read and write:
 * the app's properties in Jira (`/rest/forge/1/app/properties`), always called
 * as the app.
 *
 * Why not Forge storage: KVS, custom entities and Forge SQL are separate for
 * each installation. The app is installed in Jira and in Confluence, and MCP
 * tool calls run in the Confluence installation, so anything they kept in
 * Forge storage never reached the Jira panel. Both installations call Jira's
 * REST API, so a Jira app property is one place for both.
 *
 * Only the app can write an app property: no person can, whatever their
 * rights on a work item, so a stored run cannot be rewritten by hand.
 *
 * Jira refuses a value over 32 KB. A value that does not fit is gzipped,
 * base64-encoded and split into parts (`<key>~0`, `<key>~1`, ...); the head
 * property, written last, names the parts and the sha256 of the JSON, so a
 * write cut off part way reads as missing rather than as wrong data.
 */

import { route } from "@forge/api";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { JiraError, jiraJson } from "./jira.ts";

/** Under Jira's 32 KB limit, with room for the wrapper object. */
export const MAX_VALUE_BYTES = 30_000;
/** Separates a value's parts from its head key. Never used in a head key. */
export const PART = "~";

type Stored = { v: unknown } | { parts: number; sha256: string; bytes: number } | { z: string };

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

async function putRaw(key: string, value: Stored): Promise<void> {
  await jiraJson(route`/rest/forge/1/app/properties/${key}`, { method: "PUT", body: value });
}

async function getRaw(key: string): Promise<Stored | undefined> {
  try {
    const r = await jiraJson<{ value?: unknown }>(route`/rest/forge/1/app/properties/${key}`);
    const v = r.body?.value;
    // Jira hands the value back as the JSON text it was given.
    return (typeof v === "string" ? JSON.parse(v) : v) as Stored | undefined;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return undefined;
    throw e;
  }
}

/** Whether anything is stored under `key` (reads only the head). */
export async function hasKey(key: string): Promise<boolean> {
  return (await getRaw(key)) !== undefined;
}

/** Store any JSON value under `key`, split into parts when it is too big for one property. */
export async function putJson(key: string, value: unknown): Promise<void> {
  if (key.includes(PART)) throw new Error(`app property key ${key} must not contain "${PART}"`);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) <= MAX_VALUE_BYTES) {
    await putRaw(key, { v: value });
    return;
  }
  const z = gzipSync(json).toString("base64");
  const count = Math.ceil(z.length / MAX_VALUE_BYTES);
  for (let i = 0; i < count; i++) {
    await putRaw(`${key}${PART}${i}`, { z: z.slice(i * MAX_VALUE_BYTES, (i + 1) * MAX_VALUE_BYTES) });
  }
  await putRaw(key, { parts: count, sha256: sha256(json), bytes: Buffer.byteLength(json) });
}

/** The value under `key`, or undefined when there is none. Throws if its parts do not add up. */
export async function getJson<T>(key: string): Promise<T | undefined> {
  const head = await getRaw(key);
  if (head === undefined) return undefined;
  if ("v" in head) return head.v as T;
  if (!("parts" in head)) throw new Error(`app property ${key} is not a head value`);
  const parts = await Promise.all(Array.from({ length: head.parts }, (_, i) => getRaw(`${key}${PART}${i}`)));
  const z = parts
    .map((p, i) => {
      if (!p || !("z" in p)) throw new Error(`app property ${key}: part ${i} of ${head.parts} is missing`);
      return p.z;
    })
    .join("");
  const json = gunzipSync(Buffer.from(z, "base64")).toString("utf8");
  if (sha256(json) !== head.sha256) throw new Error(`app property ${key}: its parts do not match the recorded hash`);
  return JSON.parse(json) as T;
}

/** Remove `key` and any parts it was split into. Nothing stored is not an error. */
export async function deleteKey(key: string): Promise<void> {
  if (key.includes(PART)) throw new Error(`app property key ${key} must not contain "${PART}"`);
  const head = await getRaw(key);
  const parts = head && "parts" in head ? head.parts : 0;
  await jiraJson(route`/rest/forge/1/app/properties/${key}`, { method: "DELETE", accept: [404] });
  for (let i = 0; i < parts; i++) await jiraJson(route`/rest/forge/1/app/properties/${`${key}${PART}${i}`}`, { method: "DELETE", accept: [404] });
}

/** Every head key that starts with `prefix` (parts left out), in Jira's order. */
export async function listKeys(prefix: string): Promise<string[]> {
  const r = await jiraJson<{ keys?: { key: string }[] }>(route`/rest/forge/1/app/properties`);
  return (r.body?.keys ?? []).map((k) => k.key).filter((k) => k.startsWith(prefix) && !k.includes(PART));
}
