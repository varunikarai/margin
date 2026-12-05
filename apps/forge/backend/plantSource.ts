/**
 * Where the plant data comes from. The only I/O for plant data.
 *
 * MARGIN_PLANT_SOURCE unset (the default): the plant bundled from
 * demo-plant/plant.json, exactly as before.
 *
 * MARGIN_PLANT_SOURCE=sql: the Forge SQL equipment register. Its table is
 * created on first use (and by the install/upgrade trigger) and seeded from
 * the bundled plant when empty. Any SQL failure is thrown, never replaced by
 * the bundled data, so a gate that cannot read the register refuses instead
 * of checking against data that may be out of date.
 *
 * Replacing the register (the CSV import) cannot use a transaction, so it is
 * guarded instead: a marker in Forge storage says "importing" while rows are
 * replaced, then records the hash of what was written. getPlant refuses while
 * the marker says importing, or when the rows no longer hash to the recorded
 * value, so a half-written or edited-behind-our-back register fails closed.
 * The first fill from the bundled plant is guarded the same way: a seed cut
 * off part way leaves the marker, so checks refuse instead of reading the
 * rows written so far as the whole plant, and the seed starts again once the
 * marker is older than any Forge invocation can run.
 *
 * KVS and Forge SQL are separate for each installation, and MCP tool calls
 * run in the Confluence installation, whose own table is only ever seeded
 * from the bundled plant. So an import also writes the register to a Jira app
 * property (appStore.ts), which both installations read. An installation
 * that has not imported itself uses that shared copy once one exists, so an
 * agent over MCP and the Jira gate check against the same register.
 */

import { kvs } from "@forge/kvs";
import { migrationRunner, sql } from "@forge/sql";
import type { Equipment } from "@margin/engine";
import { getJson, putJson } from "./appStore.ts";
import { hashOf } from "./core/history.ts";
import { loadPlant } from "./core/plant.ts";
import { DELETE_ALL, INSERT_ITEM, PLANT_MIGRATIONS, type PlantRow, SELECT_PLANT, fromRows, toParams } from "./core/plantRows.ts";

/** What the register holds and who last replaced it. */
export interface RegisterState {
  status: "ready" | "importing";
  /** hashOf(items) when ready. */
  hash?: string;
  count?: number;
  at: string;
  by?: string;
  how: "seed" | "import";
}

export const REGISTER_STATE_KEY = "register:state";

/** App property holding the register as last imported, readable by both installations. */
export const REGISTER_SNAPSHOT_KEY = "margin.register.current";

export type RegisterSnapshot =
  | { status: "importing"; at: string; by?: string }
  | { status: "ready"; hash: string; count: number; at: string; by?: string; items: Equipment[] };

/** Longer than any Forge invocation runs: a seed marker this old was cut off, not still running. */
export const SEED_STALE_MS = 15 * 60 * 1000;

function interruptedSeed(state: RegisterState | undefined, now: Date): boolean {
  return state?.status === "importing" && state.how === "seed" && now.getTime() - Date.parse(state.at) > SEED_STALE_MS;
}

/**
 * Whether the bundled plant may be written into the register: "fill" an empty
 * one, "redo" a seed that was cut off, or "no". Only a register no import has
 * claimed is seeded: no marker and an empty table, a stale cut-off seed, or a
 * table emptied after a finished seed. An import marker, finished or not,
 * always means no, so a check that lands between an import's DELETE and its
 * first INSERT refuses instead of refilling the demo plant over the import.
 */
function seedNeeded(state: RegisterState | undefined, empty: boolean, now: Date): "fill" | "redo" | "no" {
  if (interruptedSeed(state, now)) return "redo";
  if (!empty) return "no";
  if (state === undefined) return "fill";
  return state.how === "seed" && state.status === "ready" ? "fill" : "no";
}

export class RegisterUnavailableError extends Error {
  override name = "RegisterUnavailableError";
}

export async function registerState(): Promise<RegisterState | undefined> {
  return kvs.get<RegisterState>(REGISTER_STATE_KEY);
}

export function plantSource(): "bundled" | "sql" {
  return (process.env["MARGIN_PLANT_SOURCE"] ?? "").trim().toLowerCase() === "sql" ? "sql" : "bundled";
}

let schemaReady: Promise<void> | undefined;

/** Create the register's tables (idempotent; Forge SQL records which migrations ran). */
export function ensurePlantSchema(): Promise<void> {
  if (!schemaReady) {
    let runner = migrationRunner;
    for (const [name, ddl] of PLANT_MIGRATIONS) runner = runner.enqueue(name, ddl);
    schemaReady = runner.run().then(
      () => undefined,
      (err: unknown) => {
        schemaReady = undefined; // let the next call try again
        throw err;
      },
    );
  }
  return schemaReady;
}

async function readRows(): Promise<PlantRow[]> {
  const res = await sql.executeRaw<PlantRow>(SELECT_PLANT);
  return res.rows;
}

/**
 * Seed the register from the bundled plant if it is empty, or if an earlier
 * seed was cut off part way. Returns how many items were written.
 */
export async function seedPlantIfEmpty(now = new Date()): Promise<number> {
  await ensurePlantSchema();
  const need = seedNeeded(await registerState(), (await readRows()).length === 0, now);
  if (need === "no") return 0;
  const items = loadPlant();
  const at = now.toISOString();
  await kvs.set(REGISTER_STATE_KEY, { status: "importing", at, how: "seed" } satisfies RegisterState);
  if (need === "redo") await sql.executeRaw(DELETE_ALL);
  for (const [i, e] of items.entries()) {
    await sql.prepare(INSERT_ITEM).bindParams(...toParams(e, i)).execute();
  }
  await kvs.set(REGISTER_STATE_KEY, { status: "ready", hash: hashOf(items), count: items.length, at, how: "seed" } satisfies RegisterState);
  return items.length;
}

/**
 * Replace the whole register with `items` (already validated by readRegister).
 * Throws, leaving the marker at "importing" so every check refuses, if the rows
 * read back differ from what was written; importing again clears it.
 */
export async function replacePlant(items: Equipment[], by: string | undefined, now = new Date()): Promise<RegisterState> {
  if (plantSource() !== "sql") {
    throw new RegisterUnavailableError("The plant is read from the bundled file. Set MARGIN_PLANT_SOURCE=sql to keep an editable register (INSTALL.md).");
  }
  if (items.length === 0) throw new RegisterUnavailableError("An import must contain at least one item.");
  await ensurePlantSchema();
  const at = now.toISOString();
  await kvs.set(REGISTER_STATE_KEY, { status: "importing", at, by, how: "import" } satisfies RegisterState);
  await putJson(REGISTER_SNAPSHOT_KEY, { status: "importing", at, by } satisfies RegisterSnapshot);
  await sql.executeRaw(DELETE_ALL);
  for (const [i, e] of items.entries()) {
    await sql.prepare(INSERT_ITEM).bindParams(...toParams(e, i)).execute();
  }
  const written = fromRows(await readRows());
  const hash = hashOf(items);
  if (hashOf(written) !== hash) {
    throw new Error(`the register read back after the import does not match what was written (${written.length} of ${items.length} items); import again`);
  }
  await putJson(REGISTER_SNAPSHOT_KEY, { status: "ready", hash, count: items.length, at, by, items } satisfies RegisterSnapshot);
  const state: RegisterState = { status: "ready", hash, count: items.length, at, by, how: "import" };
  await kvs.set(REGISTER_STATE_KEY, state);
  return state;
}

/**
 * The imported register from the shared app property, or undefined when no
 * import has written one yet. Refuses while an import is under way (or was
 * cut off), and when the stored items no longer hash to the recorded value.
 */
async function sharedRegister(): Promise<Equipment[] | undefined> {
  const snap = await getJson<RegisterSnapshot>(REGISTER_SNAPSHOT_KEY);
  if (snap === undefined) return undefined;
  if (snap.status === "importing") {
    throw new RegisterUnavailableError(`the equipment register is being replaced (started ${snap.at}); checks refuse until it finishes`);
  }
  if (!Array.isArray(snap.items) || snap.items.length === 0 || hashOf(snap.items) !== snap.hash) {
    throw new RegisterUnavailableError("the shared copy of the equipment register does not match its last import; import it again before checking");
  }
  return snap.items;
}

/** The plant every check runs against. */
export async function getPlant(now = new Date()): Promise<Equipment[]> {
  if (plantSource() === "bundled") return loadPlant();
  await ensurePlantSchema();
  // The installation that imported (Jira) reads its own guarded table. Any
  // other (Confluence, where MCP runs) uses the shared copy of that import.
  if ((await registerState())?.how !== "import") {
    const shared = await sharedRegister();
    if (shared) return shared;
  }
  let rows = await readRows();
  if (seedNeeded(await registerState(), rows.length === 0, now) !== "no") {
    await seedPlantIfEmpty(now);
    rows = await readRows();
  }
  const state = await registerState();
  if (state?.status === "importing") {
    const what = state.how === "seed" ? "filled from the bundled plant" : "replaced";
    throw new RegisterUnavailableError(`the equipment register is being ${what} (started ${state.at}); checks refuse until it finishes`);
  }
  if (rows.length === 0) throw new Error("the Forge SQL equipment register is empty");
  const items = fromRows(rows);
  if (state?.hash && hashOf(items) !== state.hash) {
    throw new RegisterUnavailableError("the equipment register no longer matches its last import or seed; import it again before checking");
  }
  return items;
}

/** For tests: forget that the schema was created. */
export function _resetPlantSourceForTests(): void {
  schemaReady = undefined;
}
