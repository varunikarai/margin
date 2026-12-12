/**
 * Resolver for the "Margin equipment register" Jira admin page: check a
 * pasted CSV register, import it into the Forge SQL register, or copy out the
 * register in use. Every call must come from the admin page (Jira shows that
 * page to Jira administrators only) and from a user Jira says holds the global
 * ADMINISTER permission, asked again on each call, so the register stays shut
 * even if the page were ever shown to someone else. Anything that stops that
 * answer (an error, an odd reply) refuses. An import happens only for a
 * register that reads with no errors, and each one that touches the register
 * appends a record to the import history (registerHistory.ts).
 */

import { route } from "@forge/api";
import Resolver from "@forge/resolver";
import type { Equipment } from "@margin/engine";
import { type RegisterDiff, type RegisterError, diffRegister, droppedValues, liquidRangeSuspects, readRegister, unitSuspects, writeRegister } from "./core/registerCsv.ts";
import { hashOf } from "./core/history.ts";
import { jiraJson } from "./jira.ts";
import { RegisterUnavailableError, type RegisterState, getPlant, plantSource, registerState, replacePlant } from "./plantSource.ts";
import { type ImportRecord, appendImport, listImports } from "./registerHistory.ts";
import { recreateSample, removeSample, sampleStatus } from "./sample.ts";

export const REGISTER_MODULE = "margin-register";
const MAX_CSV_CHARS = 2_000_000;

export interface RegisterStatus {
  source: "bundled" | "sql";
  count?: number;
  state?: RegisterState;
  error?: string;
  /** The newest imports, newest first (SQL register only). */
  imports?: ImportRecord[];
  /** Why the import history could not be read. */
  importsError?: string;
}

export interface RegisterCheck {
  errors: RegisterError[];
  count?: number;
  diff?: RegisterDiff;
  /** Values moved ten times or more against the register in use: likely the wrong unit. */
  suspect?: string[];
  /** Liquid properties outside the usual range for a liquid, with nothing on record to compare with: likely the wrong unit. */
  outOfRange?: string[];
  /** Values on record that the import would drop from an item it keeps (a limit, the relief valve, a downstream item). */
  dropped?: string[];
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

export async function checkRegister(csv: unknown): Promise<RegisterCheck & { items: Equipment[]; currentHash?: string }> {
  const text = typeof csv === "string" ? csv : "";
  const canImport = plantSource() === "sql";
  if (text.length > MAX_CSV_CHARS) return { errors: [{ line: 1, message: `the text is longer than ${MAX_CSV_CHARS} characters` }], canImport, items: [] };
  const r = readRegister(text);
  if (r.errors.length) return { errors: r.errors, canImport, items: [] };
  const now = await current();
  return {
    errors: [],
    count: r.items.length,
    diff: diffRegister(now.items, r.items),
    suspect: now.error ? [] : unitSuspects(now.items, r.items),
    outOfRange: liquidRangeSuspects(now.error ? [] : now.items, r.items),
    dropped: now.error ? [] : droppedValues(now.items, r.items),
    currentError: now.error,
    canImport,
    items: r.items,
    currentHash: now.error ? undefined : hashOf(now.items),
  };
}

export interface ImportResult {
  errors: RegisterError[];
  state?: RegisterState;
  diff?: RegisterDiff;
  /** The import went through but its history record could not be written. */
  historyError?: string;
}

/**
 * Check and import `csv`, then append the import to the history. A failure
 * that left the register untouched (the bundled plant is in use, nothing to
 * import) is not recorded; one that touched it is, as "failed", since the
 * register then refuses checks until the next import.
 */
export async function importRegister(csv: unknown, by: string | undefined, now = new Date()): Promise<ImportResult> {
  const checked = await checkRegister(csv);
  if (checked.errors.length) return { errors: checked.errors };
  const base = {
    at: now.toISOString(),
    by,
    oldHash: checked.currentHash,
    oldError: checked.currentError,
    newHash: hashOf(checked.items),
    count: checked.items.length,
    diff: checked.diff!,
  };
  let result: ImportResult;
  try {
    result = { errors: [], state: await replacePlant(checked.items, by, now), diff: checked.diff };
  } catch (err) {
    if (err instanceof RegisterUnavailableError) return { errors: [{ line: 0, message: message(err) }] };
    result = { errors: [{ line: 0, message: message(err) }] };
  }
  try {
    await appendImport({ ...base, outcome: result.state ? "imported" : "failed", ...(result.state ? {} : { error: result.errors[0]!.message }) });
  } catch (err) {
    result.historyError = `the import history could not be written: ${message(err)}`;
  }
  return result;
}

const resolver = new Resolver();

resolver.define("registerStatus", async ({ context }): Promise<RegisterStatus> => {
  await onlyAdminsFromAdminPage(context);
  const source = plantSource();
  const now = await current();
  const status: RegisterStatus = { source, count: now.error ? undefined : now.items.length, error: now.error };
  if (source === "sql") {
    status.state = await registerState();
    try {
      status.imports = await listImports();
    } catch (err) {
      status.importsError = message(err);
    }
  }
  return status;
});

resolver.define("registerCheck", async ({ payload, context }): Promise<RegisterCheck> => {
  await onlyAdminsFromAdminPage(context);
  const { items: _items, currentHash: _hash, ...result } = await checkRegister((payload as { csv?: unknown })?.csv);
  return result;
});

resolver.define("registerImport", async ({ payload, context }): Promise<ImportResult> => {
  await onlyAdminsFromAdminPage(context);
  return importRegister((payload as { csv?: unknown })?.csv, context?.accountId as string | undefined);
});

resolver.define("registerExport", async ({ context }) => {
  await onlyAdminsFromAdminPage(context);
  const now = await current();
  return now.error ? { error: now.error } : { csv: writeRegister(now.items) };
});

// Sample data: the same admin-only guard as the register.
resolver.define("sampleStatus", async ({ context }) => {
  await onlyAdminsFromAdminPage(context);
  return sampleStatus();
});

resolver.define("removeSample", async ({ payload, context }) => {
  await onlyAdminsFromAdminPage(context);
  // The page asks the admin first; the resolver refuses a call that did not.
  if ((payload as { confirm?: unknown })?.confirm !== "remove") return { error: "Removal was not confirmed; nothing was removed." };
  return removeSample(context?.accountId as string | undefined);
});

resolver.define("recreateSample", async ({ context }) => {
  await onlyAdminsFromAdminPage(context);
  return recreateSample(context?.accountId as string | undefined);
});

export const handler = resolver.getDefinitions();
