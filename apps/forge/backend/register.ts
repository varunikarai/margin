/**
 * Resolver for the "Margin equipment register" Jira admin page: check a
 * pasted CSV register, import it into the Forge SQL register, or copy out the
 * register in use. Every call must come from the admin page (Jira shows that
 * page to Jira administrators only) and from a user Jira says holds the global
 * ADMINISTER permission, asked again on each call, so the register stays shut
 * even if the page were ever shown to someone else. Anything that stops that
 * answer (an error, an odd reply) refuses. An import happens only for a
 * register that reads with no errors.
 */

import { route } from "@forge/api";
import Resolver from "@forge/resolver";
import type { Equipment } from "@margin/engine";
import { type RegisterDiff, type RegisterError, diffRegister, readRegister, writeRegister } from "./core/registerCsv.ts";
import { jiraJson } from "./jira.ts";
import { type RegisterState, getPlant, plantSource, registerState, replacePlant } from "./plantSource.ts";

export const REGISTER_MODULE = "margin-register";
const MAX_CSV_CHARS = 2_000_000;

export interface RegisterStatus {
  source: "bundled" | "sql";
  count?: number;
  state?: RegisterState;
  error?: string;
}

export interface RegisterCheck {
  errors: RegisterError[];
  count?: number;
  diff?: RegisterDiff;
  currentError?: string;
  canImport: boolean;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const NOT_ADMIN_PAGE = "The equipment register can only be changed from its admin page.";
export const NOT_ADMIN = "The equipment register can only be read or changed by a Jira administrator.";

interface MyPermissions {
  permissions?: { ADMINISTER?: { havePermission?: unknown } };
}

/** Whether the calling user holds Jira's global ADMINISTER permission. False on any error. */
export async function callerIsJiraAdmin(): Promise<boolean> {
  try {
    const r = await jiraJson<MyPermissions>(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { as: "user" });
    return r.body?.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

/** Refuses unless the call comes from the admin page and the caller is a Jira administrator. */
export async function onlyAdminsFromAdminPage(context: { moduleKey?: string } | undefined): Promise<void> {
  if (context?.moduleKey !== REGISTER_MODULE) throw new Error(NOT_ADMIN_PAGE);
  if (!(await callerIsJiraAdmin())) throw new Error(NOT_ADMIN);
}

async function current(): Promise<{ items: Equipment[]; error?: string }> {
  try {
    return { items: await getPlant() };
  } catch (err) {
    return { items: [], error: message(err) };
  }
}

export async function checkRegister(csv: unknown): Promise<RegisterCheck & { items: Equipment[] }> {
  const text = typeof csv === "string" ? csv : "";
  const canImport = plantSource() === "sql";
  if (text.length > MAX_CSV_CHARS) return { errors: [{ line: 1, message: `the text is longer than ${MAX_CSV_CHARS} characters` }], canImport, items: [] };
  const r = readRegister(text);
  if (r.errors.length) return { errors: r.errors, canImport, items: [] };
  const now = await current();
  return { errors: [], count: r.items.length, diff: diffRegister(now.items, r.items), currentError: now.error, canImport, items: r.items };
}

const resolver = new Resolver();

resolver.define("registerStatus", async ({ context }): Promise<RegisterStatus> => {
  await onlyAdminsFromAdminPage(context);
  const source = plantSource();
  const now = await current();
  return { source, count: now.error ? undefined : now.items.length, state: source === "sql" ? await registerState() : undefined, error: now.error };
});

resolver.define("registerCheck", async ({ payload, context }): Promise<RegisterCheck> => {
  await onlyAdminsFromAdminPage(context);
  const { items: _items, ...result } = await checkRegister((payload as { csv?: unknown })?.csv);
  return result;
});

resolver.define("registerImport", async ({ payload, context }) => {
  await onlyAdminsFromAdminPage(context);
  const checked = await checkRegister((payload as { csv?: unknown })?.csv);
  if (checked.errors.length) return { errors: checked.errors };
  try {
    const state = await replacePlant(checked.items, context?.accountId as string | undefined);
    return { errors: [], state, diff: checked.diff };
  } catch (err) {
    return { errors: [{ line: 0, message: message(err) }] };
  }
});

resolver.define("registerExport", async ({ context }) => {
  await onlyAdminsFromAdminPage(context);
  const now = await current();
  return now.error ? { error: now.error } : { csv: writeRegister(now.items) };
});

export const handler = resolver.getDefinitions();
