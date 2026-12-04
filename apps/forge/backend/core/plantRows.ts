/**
 * The equipment register as Forge SQL rows, and back. Pure: no Forge APIs.
 *
 * One row per item; the design data, downstream list and relief basis are
 * JSON columns, so the engine's Equipment shape round-trips exactly. `seq`
 * keeps the plant file's order, so the plant hash (and with it every recorded
 * verdict's "plant changed since" flag) is the same whichever source is read.
 */

import type { Equipment } from "@margin/engine";

export const PLANT_TABLE = "equipment";

/** Forge SQL migrations, in order. Names are permanent once deployed: add, never edit. */
export const PLANT_MIGRATIONS: readonly (readonly [string, string])[] = [
  [
    "v001_create_equipment",
    `CREATE TABLE IF NOT EXISTS ${PLANT_TABLE} (
      tag VARCHAR(64) NOT NULL PRIMARY KEY,
      seq INT NOT NULL,
      kind VARCHAR(32) NOT NULL,
      name VARCHAR(255) NULL,
      design JSON NOT NULL,
      downstream JSON NULL,
      relief_basis JSON NULL
    )`,
  ],
];

export const SELECT_PLANT = `SELECT tag, seq, kind, name, design, downstream, relief_basis FROM ${PLANT_TABLE} ORDER BY seq, tag`;
export const DELETE_ALL = `DELETE FROM ${PLANT_TABLE}`;
export const INSERT_ITEM = `INSERT INTO ${PLANT_TABLE} (tag, seq, kind, name, design, downstream, relief_basis) VALUES (?, ?, ?, ?, ?, ?, ?)`;

export interface PlantRow {
  tag: string;
  seq: number;
  kind: string;
  name: string | null;
  design: unknown;
  downstream: unknown;
  relief_basis: unknown;
}

export class PlantDataError extends Error {
  override name = "PlantDataError";
}

/** Parameters for INSERT_ITEM, in column order. */
export function toParams(e: Equipment, seq: number): (string | number | null)[] {
  return [
    e.tag,
    seq,
    e.kind,
    e.name ?? null,
    JSON.stringify(e.design ?? {}),
    e.downstream === undefined ? null : JSON.stringify(e.downstream),
    e.reliefBasis === undefined ? null : JSON.stringify(e.reliefBasis),
  ];
}

/** A JSON column may come back parsed or as text, depending on the driver. */
function json(v: unknown, what: string): unknown {
  if (v === null || v === undefined) return undefined;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    throw new PlantDataError(`${what} is not valid JSON`);
  }
}

export function fromRow(r: PlantRow): Equipment {
  if (typeof r.tag !== "string" || r.tag === "") throw new PlantDataError("an equipment row has no tag");
  const design = json(r.design, `${r.tag}.design`);
  if (design === undefined || typeof design !== "object" || Array.isArray(design)) {
    throw new PlantDataError(`${r.tag}.design must be an object`);
  }
  const e: Equipment = { tag: r.tag, kind: r.kind as Equipment["kind"], design: design as Equipment["design"] };
  if (r.name !== null && r.name !== undefined) e.name = r.name;
  const downstream = json(r.downstream, `${r.tag}.downstream`);
  if (downstream !== undefined) e.downstream = downstream as string[];
  const relief = json(r.relief_basis, `${r.tag}.relief_basis`);
  if (relief !== undefined) e.reliefBasis = relief as Equipment["reliefBasis"];
  return e;
}

export function fromRows(rows: PlantRow[]): Equipment[] {
  return [...rows].sort((a, b) => a.seq - b.seq || (a.tag < b.tag ? -1 : 1)).map(fromRow);
}
