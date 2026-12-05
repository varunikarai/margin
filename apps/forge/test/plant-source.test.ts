import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Forge SQL is an in-memory table here: the register's whole contract is
// "create, seed when empty, read in order", so that is what the fake does.
const table: unknown[][] = [];
const store = new Map<string, unknown>();

vi.mock("@forge/kvs", () => ({
  kvs: {
    async get(k: string) {
      return store.get(k);
    },
    async set(k: string, v: unknown) {
      store.set(k, structuredClone(v));
    },
  },
}));
// Jira app properties, shared by both installations (appStore.ts).
const shared = new Map<string, unknown>();
vi.mock("../backend/appStore.ts", () => ({
  async getJson(k: string) {
    return shared.has(k) ? JSON.parse(JSON.stringify(shared.get(k))) : undefined;
  },
  async putJson(k: string, v: unknown) {
    shared.set(k, JSON.parse(JSON.stringify(v)));
  },
}));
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
        if (q.startsWith("DELETE")) {
          table.length = 0;
          return { rows: { affectedRows: 0 } };
        }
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
import {
  REGISTER_SNAPSHOT_KEY,
  REGISTER_STATE_KEY,
  RegisterUnavailableError,
  SEED_STALE_MS,
  _resetPlantSourceForTests,
  getPlant,
  plantSource,
  registerState,
  replacePlant,
  seedPlantIfEmpty,
} from "../backend/plantSource.ts";

const rowsOf = (params: unknown[][]) =>
  params.map((p) => ({ tag: p[0], seq: p[1], kind: p[2], name: p[3], design: p[4], downstream: p[5], relief_basis: p[6] }) as never);

beforeEach(() => {
  table.length = 0;
  store.clear();
  shared.clear();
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

  it("refuses a register changed outside an import or seed, rather than check against it", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const design = JSON.parse(table[1]![4] as string);
    design.designPressure.value = 16;
    table[1]![4] = JSON.stringify(design);
    await expect(getPlant()).rejects.toThrow(RegisterUnavailableError);
  });

  it("reads a register seeded before the import guard existed (no recorded hash)", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    store.delete(REGISTER_STATE_KEY);
    expect(await getPlant()).toEqual(loadPlant());
  });

  it("refuses a register whose first fill was cut off part way, then fills it again once that fill is stale", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    const t0 = new Date("2026-12-05T10:00:00Z");
    let inserts = 0;
    const realPush = table.push.bind(table);
    table.push = (...rows: unknown[][]) => {
      if (++inserts > 20) throw new Error("invocation timed out");
      return realPush(...rows);
    };
    await expect(seedPlantIfEmpty(t0)).rejects.toThrow("invocation timed out");
    table.push = realPush;
    expect(table).toHaveLength(20);
    // A check during or right after the cut-off fill must not read 20 rows as the plant.
    await expect(getPlant(new Date(t0.getTime() + 60_000))).rejects.toThrow(/being filled from the bundled plant/);
    expect(table).toHaveLength(20);
    // Once the marker is older than any invocation, the next check fills it again from scratch.
    const later = new Date(t0.getTime() + SEED_STALE_MS + 1);
    expect(await getPlant(later)).toEqual(loadPlant());
    expect(table).toHaveLength(loadPlant().length);
    expect(await registerState()).toMatchObject({ status: "ready", hash: hashOf(loadPlant()), how: "seed" });
  });

  it("does not seed over a register that holds an import", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const next = loadPlant().slice(0, 10);
    await replacePlant(next, "user-1");
    expect(await seedPlantIfEmpty(new Date(Date.now() + 2 * SEED_STALE_MS))).toBe(0);
    expect(await getPlant()).toEqual(next);
  });

  it("refuses, and does not refill the demo plant, when a check lands between an import's DELETE and its first INSERT", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const marker = { status: "importing", at: "2026-12-05T10:00:00.000Z", by: "user-1", how: "import" };
    store.set(REGISTER_STATE_KEY, marker);
    table.length = 0;
    await expect(getPlant(new Date("2026-12-05T10:00:00.050Z"))).rejects.toThrow(/being replaced/);
    // An import is never reverted to the demo plant, however old its marker.
    await expect(getPlant(new Date(Date.parse(marker.at) + 2 * SEED_STALE_MS))).rejects.toThrow(/being replaced/);
    expect(await seedPlantIfEmpty(new Date(Date.parse(marker.at) + 2 * SEED_STALE_MS))).toBe(0);
    expect(await registerState()).toEqual(marker);
    expect(table).toHaveLength(0);
  });

  it("does not refill an emptied register that held a finished import, but does one that held the seed", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    table.length = 0;
    expect(await getPlant()).toEqual(loadPlant());
    await replacePlant(loadPlant().slice(0, 10), "user-1");
    table.length = 0;
    await expect(getPlant()).rejects.toThrow(/empty/);
    expect(table).toHaveLength(0);
    expect((await registerState())!.how).toBe("import");
  });

  it("throws on an SQL failure instead of falling back to the bundled plant", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    failNext = "SQL storage unavailable";
    await expect(getPlant()).rejects.toThrow("SQL storage unavailable");
  });
});

describe("register import", () => {
  const edited = () => {
    const plant = structuredClone(loadPlant());
    plant.find((e) => e.tag === "E-101")!.design["designPressure"]!.value = 16;
    return plant.filter((e) => e.tag !== "PT-501");
  };

  it("replaces the register, records who and what, and the checks read the new plant", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const next = edited();
    const state = await replacePlant(next, "user-1", new Date("2026-12-05T10:00:00Z"));
    expect(state).toEqual({ status: "ready", hash: hashOf(next), count: next.length, at: "2026-12-05T10:00:00.000Z", by: "user-1", how: "import" });
    expect(await registerState()).toEqual(state);
    const plant = await getPlant();
    expect(plant).toEqual(next);
    expect(plant.find((e) => e.tag === "E-101")!.design["designPressure"]!.value).toBe(16);
  });

  it("is refused while the plant comes from the bundled file", async () => {
    await expect(replacePlant(edited(), "user-1")).rejects.toThrow(/MARGIN_PLANT_SOURCE=sql/);
    expect(executed).toEqual([]);
  });

  it("leaves every check refusing if the import stops half way, until an import completes", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    failNext = "connection lost";
    await expect(replacePlant(edited(), "user-1")).rejects.toThrow("connection lost");
    expect((await registerState())!.status).toBe("importing");
    await expect(getPlant()).rejects.toThrow(/being replaced/);
    await replacePlant(edited(), "user-1");
    expect(await getPlant()).toEqual(edited());
  });
});

describe("the register across installations (MCP runs in the Confluence one)", () => {
  // KVS and SQL are per installation: switching `store` and `table` stands in
  // for moving from the Jira installation to the Confluence one, while
  // `shared` (Jira app properties) is the same for both.
  const other = () => {
    store.clear();
    table.length = 0;
    _resetPlantSourceForTests();
  };
  const lowered = () => {
    const plant = structuredClone(loadPlant());
    plant.find((e) => e.tag === "E-101")!.design["designPressure"]!.value = 9;
    return plant;
  };

  it("before any import, both read the seeded bundled plant", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    expect(await getPlant()).toEqual(loadPlant());
    other();
    expect(await getPlant()).toEqual(loadPlant());
  });

  it("an import in Jira is what the other installation checks against, not its own seed", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    const next = lowered();
    await replacePlant(next, "user-1", new Date("2026-12-05T10:00:00Z"));
    expect(shared.get(REGISTER_SNAPSHOT_KEY)).toMatchObject({ status: "ready", hash: hashOf(next), count: next.length, by: "user-1" });
    other();
    await seedPlantIfEmpty(); // its own table holds the demo plant
    const plant = await getPlant();
    expect(plant).toEqual(next);
    expect(plant.find((e) => e.tag === "E-101")!.design["designPressure"]!.value).toBe(9);
  });

  it("the other installation refuses while a Jira import is under way or was cut off", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    failNext = "connection lost";
    await expect(replacePlant(lowered(), "user-1")).rejects.toThrow("connection lost");
    other();
    await expect(getPlant()).rejects.toThrow(/being replaced/);
  });

  it("the other installation refuses a shared copy that does not match its hash", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    await replacePlant(lowered(), "user-1");
    const snap = shared.get(REGISTER_SNAPSHOT_KEY) as { items: { tag: string; design: Record<string, { value: number }> }[] };
    snap.items.find((e) => e.tag === "E-101")!.design["designPressure"]!.value = 99;
    other();
    await expect(getPlant()).rejects.toThrow(RegisterUnavailableError);
  });

  it("the importing installation keeps its own guards, so an emptied table still refuses", async () => {
    process.env["MARGIN_PLANT_SOURCE"] = "sql";
    await seedPlantIfEmpty();
    await replacePlant(lowered(), "user-1");
    table.length = 0;
    await expect(getPlant()).rejects.toThrow(/empty/);
  });
});
