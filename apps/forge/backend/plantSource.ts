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
 */

import { migrationRunner, sql } from "@forge/sql";
import type { Equipment } from "@margin/engine";
import { loadPlant } from "./core/plant.ts";
import { INSERT_ITEM, PLANT_MIGRATIONS, type PlantRow, SELECT_PLANT, fromRows, toParams } from "./core/plantRows.ts";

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

/** Seed the register from the bundled plant if it is empty. Returns how many items were written. */
export async function seedPlantIfEmpty(): Promise<number> {
  await ensurePlantSchema();
  if ((await readRows()).length > 0) return 0;
  const items = loadPlant();
  for (const [i, e] of items.entries()) {
    await sql.prepare(INSERT_ITEM).bindParams(...toParams(e, i)).execute();
  }
  return items.length;
}

/** The plant every check runs against. */
export async function getPlant(): Promise<Equipment[]> {
  if (plantSource() === "bundled") return loadPlant();
  await ensurePlantSchema();
  let rows = await readRows();
  if (rows.length === 0) {
    await seedPlantIfEmpty();
    rows = await readRows();
  }
  if (rows.length === 0) throw new Error("the Forge SQL equipment register is empty");
  return fromRows(rows);
}

/** For tests: forget that the schema was created. */
export function _resetPlantSourceForTests(): void {
  schemaReady = undefined;
}
