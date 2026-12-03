import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Forge SQL is an in-memory table here: the register's whole contract is
// "create, seed when empty, read in order", so that is what the fake does.
const table: unknown[][] = [];
const executed: string[] = [];
let failNext: string | undefined;

vi.mock("@forge/sql", () => {
  const runner = {
    queue: [] as string[],
    enqueue(name: string) {
      runner.queue.push(name);
      return runner;
    },
    async run() {
      executed.push(`migrate ${runner.queue.join(",")}`);
      runner.queue = [];
      return [];
    },
  };
  return {
    migrationRunner: runner,
    sql: {
      async executeRaw(q: string) {
        executed.push(q.split(" ")[0]!);
        if (failNext) {
          const msg = failNext;
          failNext = undefined;
          throw new Error(msg);
        }
        const cols = ["tag", "seq", "kind", "name", "design", "downstream", "relief_basis"];
        return { rows: table.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]]))) };
      },
      prepare(q: string) {
        let params: unknown[] = [];
        return {
          bindParams(...p: unknown[]) {
            params = p;
            return this;
          },
          async execute() {
            executed.push(q.split(" ")[0]!);
            table.push(params);
            return { rows: { affectedRows: 1 } };
          },
        };
      },
    },
  };
});

import { hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { PlantDataError, fromRow, fromRows, toParams } from "../backend/core/plantRows.ts";
import { _resetPlantSourceForTests, getPlant, plantSource, seedPlantIfEmpty } from "../backend/plantSource.ts";

const rowsOf = (params: unknown[][]) =>
  params.map((p) => ({ tag: p[0], seq: p[1], kind: p[2], name: p[3], design: p[4], downstream: p[5], relief_basis: p[6] }) as never);

beforeEach(() => {
  table.length = 0;
  executed.length = 0;
  failNext = undefined;
  _resetPlantSourceForTests();
});
afterEach(() => {
  delete process.env["MARGIN_PLANT_SOURCE"];
});

describe("plant rows", () => {
  it("round-trip the demo plant exactly, so the plant hash does not change with the source", () => {
    const plant = loadPlant();
    const back = fromRows(rowsOf(plant.map((e, i) => toParams(e, i))));
    expect(back).toEqual(plant);
    expect(hashOf(back)).toBe(hashOf(plant));
  });

  it("keep the file's order whatever order the rows arrive in", () => {
    const plant = loadPlant();
    const rows = rowsOf(plant.map((e, i) => toParams(e, i))).reverse();
    expect(fromRows(rows).map((e) => e.tag)).toEqual(plant.map((e) => e.tag));
  });

  it("accept JSON columns already parsed by the driver", () => {
    const e = fromRow({ tag: "E-1", seq: 0, kind: "exchanger", name: null, design: { designPressure: { value: 10, unit: "barg", source: "DATASHEET" } }, downstream: null, relief_basis: null });
    expect(e).toEqual({ tag: "E-1", kind: "exchanger", design: { designPressure: { value: 10, unit: "barg", source: "DATASHEET" } } });
  });

  it("refuse a row whose design data is broken rather than guess", () => {
    expect(() => fromRow({ tag: "E-1", seq: 0, kind: "exchanger", name: null, design: "{not json", downstream: null, relief_basis: null })).toThrow(PlantDataError);
    expect(() => fromRow({ tag: "E-1", seq: 0, kind: "exchanger", name: null, design: "[1]", downstream: null, relief_basis: null })).toThrow(PlantDataError);
    expect(() => fromRow({ tag: "", seq: 0, kind: "exchanger", name: null, design: "{}", downstream: null, relief_basis: null })).toThrow(PlantDataError);
  });
});

describe("plant source", () => {
  it("is the bundled plant by default, and never touches SQL", async () => {
    expect(plantSource()).toBe("bundled");
    expect(await getPlant()).toBe(loadPlant());
    expect(executed).toEqual([]);
  });

  it("with MARGIN_PLANT_SOURCE=sql, creates the table, seeds it once, and reads it back", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    const first = await getPlant();
    expect(first).toEqual(loadPlant());
    expect(executed[0]).toBe("migrate v001_create_equipment");
    expect(table).toHaveLength(loadPlant().length);
    const inserts = executed.filter((x) => x === "INSERT").length;
    await getPlant();
    expect(executed.filter((x) => x === "INSERT").length).toBe(inserts);
    expect(executed.filter((x) => x.startsWith("migrate"))).toHaveLength(1);
  });

  it("reads an edited register, not the bundled file", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const design = JSON.parse(table[1]![4] as string);
    design.designPressure.value = 16;
    table[1]![4] = JSON.stringify(design);
    const plant = await getPlant();
    expect(plant.find((e) => e.tag === "E-101")!.design["designPressure"]!.value).toBe(16);
  });

  it("throws on an SQL failure instead of falling back to the bundled plant", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    failNext = "SQL storage unavailable";
    await expect(getPlant()).rejects.toThrow("SQL storage unavailable");
  });
});
