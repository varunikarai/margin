import { describe, expect, it, vi } from "vitest";

vi.mock("@forge/kvs", () => ({ kvs: { get: async () => undefined, set: async () => undefined } }));
vi.mock("@forge/sql", () => ({ migrationRunner: {}, sql: {} }));

import { loadPlant } from "../backend/core/plant.ts";
import { writeRegister } from "../backend/core/registerCsv.ts";
import { checkRegister } from "../backend/register.ts";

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
