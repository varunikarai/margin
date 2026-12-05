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
 */

import { kvs } from "@forge/kvs";
import { migrationRunner, sql } from "@forge/sql";
import type { Equipment } from "@margin/engine";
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
  await sql.executeRaw(DELETE_ALL);
  for (const [i, e] of items.entries()) {
    await sql.prepare(INSERT_ITEM).bindParams(...toParams(e, i)).execute();
  }
  const written = fromRows(await readRows());
  const hash = hashOf(items);
  if (hashOf(written) !== hash) {
    throw new Error(`the register read back after the import does not match what was written (${written.length} of ${items.length} items); import again`);
  }
  const state: RegisterState = { status: "ready", hash, count: items.length, at, by, how: "import" };
  await kvs.set(REGISTER_STATE_KEY, state);
  return state;
}

/** The plant every check runs against. */
export async function getPlant(now = new Date()): Promise<Equipment[]> {
  if (plantSource() === "bundled") return loadPlant();
  await ensurePlantSchema();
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
