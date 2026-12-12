import { beforeEach, describe, expect, it, vi } from "vitest";

// Jira and the history store are the only I/O. The engine, check.ts, search.ts and clock.ts run for real.
const h = vi.hoisted(() => ({
  puts: [] as { path: string; body: unknown }[],
  failPut: undefined as string | undefined,
  records: [] as unknown[],
  failList: undefined as string | undefined,
  failSave: undefined as string | undefined,
}));
vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", async (real) => ({ ...(await real<typeof import("../backend/approved.ts")>()), approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({
  readChangeProperty: vi.fn(),
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown } = {}) => {
    if (init.method === "PUT" && path.value.includes("/properties/margin")) {
      if (h.failPut) throw new Error(h.failPut);
      h.puts.push({ path: path.value, body: structuredClone(init.body) });
      return { status: 200, body: undefined };
    }
    throw new Error(`unexpected Jira call ${init.method ?? "GET"} ${path.value}`);
  }),
}));
vi.mock("../backend/store.ts", () => ({
  listRecords: vi.fn(async () => {
    if (h.failList) throw new Error(h.failList);
    return h.records;
  }),
  saveRecord: vi.fn(async () => {
    if (h.failSave) throw new Error(h.failSave);
  }),
}));
vi.mock("../backend/plantSource.ts", async () => {
  const { loadPlant } = await import("../backend/core/plant.ts");
  return { getPlant: vi.fn(async () => loadPlant()) };
});

import { readChangeProperty } from "../backend/jira.ts";
import { refreshSearch } from "../backend/clock.ts";
import { run as validate } from "../backend/validator.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";

const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = (key: string) => ({ issue: { key }, transition: { from: { id: "1" }, to: { id: "2" } } });
const written = (key: string) => h.puts.find((p) => p.path === `/rest/api/3/issue/${key}/properties/margin`)?.body as Record<string, unknown> | undefined;

beforeEach(() => {
  h.puts = [];
  h.records = [];
  h.failPut = h.failList = h.failSave = undefined;
  vi.mocked(readChangeProperty).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("every recorded run writes the search property", () => {
  it("the validator's BLOCK lands in the property with the failing check and the record id", async () => {
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-1"));
    const r = await validate(event("MOC-13"));
    expect(r.result).toBe(false);
    expect(written("MOC-13")).toMatchObject({ verdict: "BLOCK", allowed: "no", failingCheck: "C2", approvalHolds: "none", source: "validator" });
    expect(written("MOC-13")?.["recordId"]).toEqual(expect.stringMatching(/^MOC-13:/));
  });

  it("an approval that is let through counts as holding at once", async () => {
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-2"));
    expect(await validate(event("MOC-4"))).toEqual({ result: true });
    expect(written("MOC-4")).toMatchObject({ allowed: "yes", approvalHolds: "yes" });
  });

  it("an approval whose record could not be stored is refused and not counted", async () => {
    h.failSave = "store down";
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-2"));
    expect((await validate(event("MOC-4"))).result).toBe(false);
    expect(written("MOC-4")).toMatchObject({ approvalHolds: "none" });
    expect(written("MOC-4")?.["recordId"]).toBeUndefined();
  });

  it("an unreadable history still copies the verdict, with the approval unknown", async () => {
    h.failList = "history down";
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-1"));
    await validate(event("MOC-13"));
    expect(written("MOC-13")).toMatchObject({ verdict: "BLOCK", approvalHolds: "unknown" });
  });

  it("a failed property write never changes the gate's answer", async () => {
    h.failPut = "HTTP 403";
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-2"));
    expect(await validate(event("MOC-4"))).toEqual({ result: true });
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-1"));
    expect((await validate(event("MOC-13"))).result).toBe(false);
  });
});

describe("the daily clock refreshes the search property", () => {
  const plant = loadPlant();
  const item = (key: string, raw: unknown, statusCategory = "indeterminate") => ({ issue: { key, summary: key, statusName: "x", statusCategory }, raw });

  it("writes every open item with a change, computed now, and skips closed or empty ones", async () => {
    const now = new Date("2026-12-05T06:00:00Z");
    const r = await refreshSearch(
      [item("MOC-5", change("change-5")), item("MOC-3", change("change-1")), item("MOC-9", change("change-5"), "done"), item("MOC-2", undefined)],
      plant,
      now,
    );
    expect(r).toEqual({ written: 2, failed: [] });
    expect(written("MOC-5")).toMatchObject({ verdict: "BLOCK", overdue: "yes", temporary: "yes", source: "c4-clock" });
    expect(written("MOC-5")?.["recordId"]).toBeUndefined();
    expect(written("MOC-3")).toMatchObject({ verdict: "BLOCK", overdue: "no" });
    expect(written("MOC-9")).toBeUndefined();
  });

  it("lists an item the engine cannot compute and still writes the rest", async () => {
    const overflow = { assetTag: "P-101", type: "temporary", expiry: "2026-12-31", newSpec: { speed: { value: 1e308, unit: "rpm", source: "USER" } } };
    const r = await refreshSearch([item("MOC-4", overflow), item("MOC-5", change("change-5"))], plant, new Date("2026-12-05T06:00:00Z"));
    expect(r).toEqual({ written: 1, failed: ["MOC-4"] });
  });
});
