import { describe, expect, it, vi } from "vitest";

vi.mock("@forge/kvs", () => ({ kvs: { get: async () => undefined, set: async () => undefined } }));
vi.mock("@forge/sql", () => ({ migrationRunner: {}, sql: {} }));

import { loadPlant } from "../backend/core/plant.ts";
import { writeRegister } from "../backend/core/registerCsv.ts";
import { checkRegister, registerStatus } from "../backend/register.ts";

describe("checking a register on the admin page", () => {
  it("reads the exported demo plant as unchanged, and says import is off while the bundled plant is in use", async () => {
    const r = await checkRegister(writeRegister(loadPlant()));
    expect(r.errors).toEqual([]);
    expect(r.count).toBe(loadPlant().length);
    expect(r.diff).toEqual({ added: [], removed: [], changed: [], unchanged: loadPlant().length });
    expect(r.canImport).toBe(false);
  });

  it("shows what would change", async () => {
    const text = writeRegister(loadPlant()).replace("E-101,exchanger,Exchanger E-101,designPressure,10,", "E-101,exchanger,Exchanger E-101,designPressure,12,");
    const r = await checkRegister(text);
    expect(r.diff!.changed).toEqual(["E-101"]);
  });

  it("returns the problems and no items for a bad register, or for something that is not text", async () => {
    const bad = await checkRegister("tag,kind\nP-1,pump");
    expect(bad.errors[0]!.message).toMatch(/first line/);
    expect(bad.items).toEqual([]);
    expect((await checkRegister(42)).errors.length).toBeGreaterThan(0);
  });
});

describe("the register page's numbers", () => {
  it("counts the items, the values and the items of each kind in the register in use", async () => {
    expect((await registerStatus()).counts).toEqual({ items: 50, values: 159, byKind: { psv: 14, pump: 10, exchanger: 8, line: 8, transmitter: 5, vessel: 5 } });
  });

  it("lists each value an import would change, with what it was and what it becomes", async () => {
    const text = writeRegister(loadPlant()).replace("E-101,exchanger,Exchanger E-101,designPressure,10,", "E-101,exchanger,Exchanger E-101,designPressure,145,");
    expect((await checkRegister(text)).valueDiff).toEqual([{ tag: "E-101", field: "designPressure", was: 10, now: 145, unit: "barg" }]);
    expect((await checkRegister(writeRegister(loadPlant()))).valueDiff).toEqual([]);
  });

  // Review of PR 215: with only the new unit, 2200 MPa → 2.2 GPa read "Was 2200, Now 2.2, GPa".
  it("names the unit it was in when an import restates a value in another unit", async () => {
    const text = writeRegister(loadPlant()).replace("E-101,exchanger,Exchanger E-101,designPressure,10,barg,", "E-101,exchanger,Exchanger E-101,designPressure,1000,kPag,");
    expect((await checkRegister(text)).valueDiff).toEqual([{ tag: "E-101", field: "designPressure", was: 10, now: 1000, unit: "kPag", wasUnit: "barg" }]);
  });

  it("lists a value added or removed with null on the missing side, sorted by tag then field", async () => {
    const lines = writeRegister(loadPlant()).split("\n");
    const e101 = lines.findIndex((l) => l.startsWith("E-101,exchanger,Exchanger E-101,designPressure,10,"));
    const without = [...lines.slice(0, e101), ...lines.slice(e101 + 1)].join("\n");
    const r = await checkRegister(without);
    expect(r.valueDiff).toContainEqual({ tag: "E-101", field: "designPressure", was: 10, now: null, unit: "barg" });
    const keys = r.valueDiff!.map((d) => `${d.tag} ${d.field}`);
    expect(keys).toEqual([...keys].sort());
  });
});
