import { beforeEach, describe, expect, it, vi } from "vitest";

// The panel, the glance and the save preview must read the plant from getPlant()
// (the register when MARGIN_PLANT_SOURCE=sql), never the bundled file. Here the
// register differs from the bundled plant: E-101's design pressure is 25 barg,
// not 10, and a pump P-777 exists only in the register.
vi.mock("@forge/resolver", () => ({ default: class { define() {} getDefinitions() { return {}; } } }));
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn(), writeChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({
  saveRecord: vi.fn(),
  listRecords: vi.fn(),
  getRecord: vi.fn(),
  getPlantSnapshot: vi.fn(),
  getPackageRef: vi.fn(async () => undefined),
}));
vi.mock("../backend/plantSource.ts", () => ({ getPlant: vi.fn() }));

import type { Equipment } from "@margin/engine";
import { loadPlant } from "../backend/core/plant.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import type { VerdictRecord } from "../backend/core/history.ts";
import { readChangeProperty, writeChangeProperty } from "../backend/jira.ts";
import { getPlant } from "../backend/plantSource.ts";
import { getPanel, glanceStatus, saveChange } from "../backend/resolvers.ts";
import { listRecords, saveRecord } from "../backend/store.ts";

const ctx = { accountId: "acc-ravi" };
let property: unknown;
let records: VerdictRecord[];

function register(): Equipment[] {
  const items = structuredClone(loadPlant());
  const e101 = items.find((e) => e.tag === "E-101")!;
  (e101.design as Record<string, unknown>).designPressure = { value: 25, unit: "barg", source: "DATASHEET" };
  const p101 = items.find((e) => e.tag === "P-101")!;
  items.push({ ...structuredClone(p101), tag: "P-777", name: "Pump only in the register" });
  return items;
}

beforeEach(() => {
  property = DEMO_CHANGES.find((d) => d.slot === "change-1")!.change; // P-101 240 → 260 mm
  records = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(getPlant).mockImplementation(async () => register());
  vi.mocked(readChangeProperty).mockImplementation(async () => property);
  vi.mocked(writeChangeProperty).mockImplementation(async (_k, v) => {
    property = v;
  });
  vi.mocked(saveRecord).mockImplementation(async (r) => {
    records.push(r);
  });
  vi.mocked(listRecords).mockImplementation(async (k) => records.filter((r) => r.issueKey === k));
});

describe("panel surfaces read the register, not the bundled plant", () => {
  it("the bundled plant would block this change; the register does not", async () => {
    const first = await getPanel("MOC-13", ctx);
    expect(first.assessment!.status).not.toBe("BLOCK");
    expect(JSON.stringify(first.assessment)).toContain("25");
  });

  it("gives the same verdict on the first view (recorded) and every later view (not recorded)", async () => {
    const first = await getPanel("MOC-13", ctx);
    expect(records).toHaveLength(1);
    const second = await getPanel("MOC-13", ctx);
    expect(records).toHaveLength(1);
    const gist = (x: typeof first.assessment) => ({ status: x!.status, headline: x!.headline, checks: x!.checks.map((c) => [c.checkId, c.status, c.arithmetic]) });
    expect(gist(second.assessment)).toEqual(gist(first.assessment));
  });

  it("the glance agrees with the panel", async () => {
    const p = await getPanel("MOC-13", ctx);
    const g = await glanceStatus("MOC-13");
    expect(g.label.startsWith(p.assessment!.status)).toBe(true);
    expect(g.label).not.toMatch(/BLOCK/);
  });

  it("saves a change on equipment that exists only in the register", async () => {
    const s = await saveChange("MOC-20", { assetTag: "P-777", impellerDiameterMm: "250" }, ctx);
    expect(s).not.toHaveProperty("error");
    expect(JSON.stringify(s)).not.toContain("not in the plant model");
  });
});
