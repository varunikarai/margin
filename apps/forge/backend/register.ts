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
import {
  type RegisterDiff,
  type RegisterError,
  diffRegister,
  droppedValues,
  liquidRangeSuspects,
  readRegister,
  unitSuspects,
  writeRegister,
} from "./core/registerCsv.ts";
import { hashOf } from "./core/history.ts";
import { jiraJson } from "./jira.ts";
import {
  RegisterUnavailableError,
  type RegisterState,
  getPlant,
  plantSource,
  registerState,
  replacePlant,
} from "./plantSource.ts";
import {
  type ImportRecord,
  appendImport,
  listImports,
} from "./registerHistory.ts";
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
  /** The register in use: items, values (anything with a value and a unit) and items of each kind. Absent when it could not be read. */
  counts?: RegisterCounts;
}

export interface RegisterCounts {
  items: number;
  values: number;
  byKind: Record<string, number>;
}

/** One value an import would change: `was` null when it adds the value, `now` null when it drops it. */
export interface ValueChange {
  tag: string;
  field: string;
  was: number | string | null;
  now: number | string | null;
  unit: string;
  /** The unit `was` is in, sent only when the import restates the value in another unit. */
  wasUnit?: string;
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
  /** Every value that differs between the register in use and the CSV, sorted by tag then field. */
  valueDiff?: ValueChange[];
  currentError?: string;
  canImport: boolean;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const NOT_ADMIN_PAGE =
  "The equipment register can only be changed from its admin page.";
export const NOT_ADMIN =
  "The equipment register can only be read or changed by a Jira administrator.";

interface MyPermissions {
  permissions?: { ADMINISTER?: { havePermission?: unknown } };
}

/** Whether the calling user holds Jira's global ADMINISTER permission. False on any error. */
export async function callerIsJiraAdmin(): Promise<boolean> {
  try {
    const r = await jiraJson<MyPermissions>(
      route`/rest/api/3/mypermissions?permissions=ADMINISTER`,
      { as: "user" },
    );
    return r.body?.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

/** Refuses unless the call comes from the admin page and the caller is a Jira administrator. */
export async function onlyAdminsFromAdminPage(
  context: { moduleKey?: string } | undefined,
): Promise<void> {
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

type Measured = { value: number | string; unit: string };
const isMeasured = (v: unknown): v is Measured =>
  typeof v === "object" && v !== null && "value" in v && "unit" in v;

/** Every value of an item by field: anything with a value and a unit, at any depth; "design." is left off the name. */
function valuesOf(item: Equipment): Map<string, Measured> {
  const out = new Map<string, Measured>();
  const walk = (v: unknown, path: string[]) => {
    if (isMeasured(v)) out.set(path.join(".").replace(/^design\./, ""), v);
    else if (Array.isArray(v))
      v.forEach((x, i) => walk(x, [...path, String(i)]));
    else if (typeof v === "object" && v !== null)
      for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
  };
  walk(item, []);
  return out;
}

export function registerCounts(items: Equipment[]): RegisterCounts {
  const byKind: Record<string, number> = {};
  let values = 0;
  for (const e of items) {
    byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    values += valuesOf(e).size;
  }
  return { items: items.length, values, byKind };
}

/** The values that differ between two registers, item by item and field by field, sorted by tag then field. */
export function valueDiff(was: Equipment[], now: Equipment[]): ValueChange[] {
  const before = new Map(was.map((e) => [e.tag, valuesOf(e)]));
  const after = new Map(now.map((e) => [e.tag, valuesOf(e)]));
  const out: ValueChange[] = [];
  for (const tag of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(tag) ?? new Map<string, Measured>();
    const b = after.get(tag) ?? new Map<string, Measured>();
    for (const field of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(field);
      const y = b.get(field);
      if (x && y && x.value === y.value && x.unit === y.unit) continue;
      out.push({
        tag,
        field,
        was: x?.value ?? null,
        now: y?.value ?? null,
        unit: (y ?? x)!.unit,
        ...(x && y && x.unit !== y.unit ? { wasUnit: x.unit } : {}),
      });
    }
  }
  const order = (s: string, t: string) => (s < t ? -1 : s > t ? 1 : 0);
  return out.sort((p, q) => order(p.tag, q.tag) || order(p.field, q.field));
}

export async function checkRegister(
  csv: unknown,
): Promise<RegisterCheck & { items: Equipment[]; currentHash?: string }> {
  const text = typeof csv === "string" ? csv : "";
  const canImport = plantSource() === "sql";
  if (text.length > MAX_CSV_CHARS)
    return {
      errors: [
        {
          line: 1,
          message: `the text is longer than ${MAX_CSV_CHARS} characters`,
        },
      ],
      canImport,
      items: [],
    };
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
    valueDiff: now.error ? undefined : valueDiff(now.items, r.items),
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
export async function importRegister(
  csv: unknown,
  by: string | undefined,
  now = new Date(),
): Promise<ImportResult> {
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
    result = {
      errors: [],
      state: await replacePlant(checked.items, by, now),
      diff: checked.diff,
    };
  } catch (err) {
    if (err instanceof RegisterUnavailableError)
      return { errors: [{ line: 0, message: message(err) }] };
    result = { errors: [{ line: 0, message: message(err) }] };
  }
  try {
    await appendImport({
      ...base,
      outcome: result.state ? "imported" : "failed",
      ...(result.state ? {} : { error: result.errors[0]!.message }),
    });
  } catch (err) {
    result.historyError = `the import history could not be written: ${message(err)}`;
  }
  return result;
}

const resolver = new Resolver();

/** What the register page shows on opening: where the register comes from, its numbers, its state and its imports. */
export async function registerStatus(): Promise<RegisterStatus> {
  const source = plantSource();
  const now = await current();
  const status: RegisterStatus = {
    source,
    count: now.error ? undefined : now.items.length,
    error: now.error,
    ...(now.error ? {} : { counts: registerCounts(now.items) }),
  };
  if (source === "sql") {
    status.state = await registerState();
    try {
      status.imports = await listImports();
    } catch (err) {
      status.importsError = message(err);
    }
  }
  return status;
}

resolver.define(
  "registerStatus",
  async ({ context }): Promise<RegisterStatus> => {
    await onlyAdminsFromAdminPage(context);
    return registerStatus();
  },
);

resolver.define(
  "registerCheck",
  async ({ payload, context }): Promise<RegisterCheck> => {
    await onlyAdminsFromAdminPage(context);
    const {
      items: _items,
      currentHash: _hash,
      ...result
    } = await checkRegister((payload as { csv?: unknown })?.csv);
    return result;
  },
);

resolver.define(
  "registerImport",
  async ({ payload, context }): Promise<ImportResult> => {
    await onlyAdminsFromAdminPage(context);
    return importRegister(
      (payload as { csv?: unknown })?.csv,
      context?.accountId as string | undefined,
    );
  },
);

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
  if ((payload as { confirm?: unknown })?.confirm !== "remove")
    return { error: "Removal was not confirmed; nothing was removed." };
  return removeSample(context?.accountId as string | undefined);
});

resolver.define("recreateSample", async ({ context }) => {
  await onlyAdminsFromAdminPage(context);
  return recreateSample(context?.accountId as string | undefined);
});

export const handler = resolver.getDefinitions();
