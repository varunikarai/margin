import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Jira and the history store are the only I/O. The store is an in-memory map here.
vi.mock("@forge/resolver", () => ({ default: class { define() {} getDefinitions() { return {}; } } }));
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn(), writeChangeProperty: vi.fn() }));
vi.mock("../backend/clock.ts", () => ({ lastClockRun: vi.fn(async () => undefined) }));
vi.mock("../backend/store.ts", () => ({
  saveRecord: vi.fn(),
  listRecords: vi.fn(),
  getRecord: vi.fn(),
  getPlantSnapshot: vi.fn(),
  getPackageRef: vi.fn(async () => undefined),
}));

import type { Equipment } from "@margin/engine";
import { approvedChanges } from "../backend/approved.ts";
import { lastClockRun } from "../backend/clock.ts";
import { readChangeProperty, writeChangeProperty } from "../backend/jira.ts";
import { getPackageRef, getPlantSnapshot, getRecord, listRecords, saveRecord } from "../backend/store.ts";
import { GLANCE_FAILED, getPanel, glance, glanceStatus, recheck, replayRecord, saveChange } from "../backend/resolvers.ts";
import { run as validate } from "../backend/validator.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import type { VerdictRecord } from "../backend/core/history.ts";

const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const read = vi.mocked(readChangeProperty);
let property: unknown;
let records: VerdictRecord[];
let plants: Map<string, Equipment[]>;
const ctx = { accountId: "acc-ravi" };

beforeEach(() => {
  property = undefined;
  records = [];
  plants = new Map();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  read.mockReset();
  read.mockImplementation(async () => property);
  vi.mocked(writeChangeProperty).mockImplementation(async (_k, v) => {
    property = v;
  });
  vi.mocked(saveRecord).mockImplementation(async (r, p) => {
    records.push(r);
    plants.set(r.plantHash, p);
  });
  vi.mocked(listRecords).mockImplementation(async (k) =>
    records.filter((r) => r.issueKey === k).sort((a, b) => (a.at < b.at ? 1 : -1)),
  );
  vi.mocked(getRecord).mockImplementation(async (id) => records.find((r) => r.id === id));
  vi.mocked(getPlantSnapshot).mockImplementation(async (h) => plants.get(h));
});

describe("panel load", () => {
  // Call counts only; the implementations set in beforeEach stay.
  afterEach(() => vi.clearAllMocks());

  it("starts the history, package and clock reads without waiting for the change", async () => {
    let release!: () => void;
    read.mockImplementation(() => new Promise((r) => (release = () => r(change("change-1")))));
    const pending = getPanel("MOC-13", ctx);
    await new Promise((r) => setTimeout(r, 0));
    // The change read has not finished, yet every other read is already under way.
    expect(listRecords).toHaveBeenCalledWith("MOC-13", 50, expect.anything());
    expect(getPackageRef).toHaveBeenCalledWith("MOC-13");
    expect(lastClockRun).toHaveBeenCalled();
    release();
    const p = await pending;
    expect(p.assessment?.status).toBeDefined();
    expect(saveRecord).toHaveBeenCalledTimes(1);
  });

  it("still fails with the change read's error when other reads succeed", async () => {
    read.mockRejectedValue(new Error("could not read MOC-13 (HTTP 503)"));
    await expect(getPanel("MOC-13", ctx)).rejects.toThrow("HTTP 503");
  });

  it("logs one timing line per load", async () => {
    await getPanel("MOC-1", ctx);
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^panel load MOC-1: \d+ ms \(.*change \d+.*\), 0 records$/));
  });
});

describe("panel history", () => {
  it("shows nothing and records nothing on an item with no change", async () => {
    const p = await getPanel("MOC-1", ctx);
    expect(p.assessment).toBeNull();
    expect(p.history).toEqual([]);
    expect(saveRecord).not.toHaveBeenCalled();
  });

  it("records a change version once on first view, then not again", async () => {
    property = change("change-1");
    const first = await getPanel("MOC-13", ctx);
    expect(first.history).toHaveLength(1);
    expect(first.history[0]).toMatchObject({ surface: "panel-view", status: "BLOCK", allowed: false, accountId: "acc-ravi" });
    expect(first.history[0]!.change).toBe("P-101 permanent: Impeller diameter 260 mm");
    // Each entry carries its own arithmetic, so an old verdict can be read after the change is edited.
    expect(first.history[0]!.checks.find((c) => c.checkId === "C2")!.arithmetic).toContain("p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg");
    expect(first.history[0]!.formulas).toBe("C1-1.1.0, C2-1.4.1, C5-1.2.1");
    expect(first.next).toMatch(/^Do not approve/);
    await getPanel("MOC-13", ctx);
    expect(records).toHaveLength(1);
  });

  it("records a save and a re-check, newest first", async () => {
    const s = await saveChange("MOC-20", { assetTag: "P-102", impellerDiameterMm: "260" }, ctx);
    expect("error" in s).toBe(false);
    await new Promise((r) => setTimeout(r, 2));
    const r = await recheck("MOC-20", ctx);
    expect(r.history.map((h) => h.surface)).toEqual(["panel-recheck", "panel-save"]);
  });

  it("does not record a refused save (an impossible value is never stored)", async () => {
    const s = await saveChange("MOC-20", { assetTag: "P-101", impellerDiameterMm: "300" }, ctx);
    expect(s).toHaveProperty("error");
    expect(records).toHaveLength(0);
  });

  it("flags a change edited after approval, in the panel and in the glance", async () => {
    property = change("change-2");
    expect(await validate({ issue: { key: "MOC-14" }, atlassianId: "acc-sup" })).toEqual({ result: true });
    let p = await getPanel("MOC-14", ctx);
    expect(p.notice).toBeUndefined();
    expect(p.approvedAt).toBeDefined();

    // Someone edits the change after approval (here straight over REST, so the panel never saw it).
    property = change("change-1");
    p = await getPanel("MOC-14", ctx);
    expect(p.notice).toMatchObject({ appearance: "error", title: "Edited after approval" });
    expect(p.notice!.text).toContain("now checks as BLOCK and would be refused");
    expect(p.history[0]).toMatchObject({ surface: "panel-view", status: "BLOCK" });
    expect(await glanceStatus("MOC-14")).toEqual({ label: "Edited after approval", type: "removed" });
  });

  it("does not call the same change re-entered through the form an edit (found by hand on MOC-14)", async () => {
    property = change("change-2"); // seeded: {value, unit}, no source
    expect(await validate({ issue: { key: "MOC-14" } })).toEqual({ result: true });
    // The same values typed into the form are stored as {value, unit, source: "USER"}.
    const s = await saveChange("MOC-14", { assetTag: "P-102", changeType: "permanent", impellerDiameterMm: "260", description: "" }, ctx);
    expect("notice" in s ? s.notice : "error").toBeUndefined();
    expect((await getPanel("MOC-14", ctx)).notice).toBeUndefined();
  });

  it("still shows the verdict when the history store is down, with a warning", async () => {
    property = change("change-1");
    vi.mocked(listRecords).mockRejectedValue(new Error("storage unavailable"));
    const p = await getPanel("MOC-13", ctx);
    expect(p.assessment?.status).toBe("BLOCK");
    expect(p.warnings[0]).toContain("storage unavailable");
  });
});

describe("a change that fails only with an approved one", () => {
  const approved = [{ id: "MOC-4", change: change("change-4") }];

  it("shows BLOCK in the panel, first recorded and then again, and in the glance", async () => {
    property = change("change-8");
    vi.mocked(approvedChanges).mockResolvedValue(approved);
    try {
      for (let i = 0; i < 2; i++) {
        const p = await getPanel("MOC-8", ctx);
        expect(p.assessment).toMatchObject({ status: "BLOCK", together: ["MOC-4"] });
      }
      expect(records).toHaveLength(1);
      expect(records[0]!.together).toEqual(approved);
      expect((await glanceStatus("MOC-8")).label).toContain("BLOCK");
    } finally {
      vi.mocked(approvedChanges).mockResolvedValue([]);
    }
  });

  it("says the verdict covers this change alone when the approved ones cannot be read, and Approve refuses", async () => {
    property = change("change-8");
    vi.mocked(approvedChanges).mockRejectedValue(new Error("HTTP 503"));
    try {
      const p = await getPanel("MOC-8", ctx);
      expect(p.assessment?.status).toBe("NEEDS_MOC");
      expect(p.warnings).toEqual([expect.stringContaining("this verdict covers this change alone: HTTP 503")]);
      expect((await validate({ issue: { key: "MOC-8" } })).result).toBe(false);
    } finally {
      vi.mocked(approvedChanges).mockResolvedValue([]);
    }
  });
});

describe("MOC package link", () => {
  it("shows where the package was last written, and nothing when it never was", async () => {
    property = change("change-1");
    expect((await getPanel("MOC-13", ctx)).mocPackage).toBeNull();
    const ref = { url: "https://x/wiki/p/1", title: "MOC package · MOC-13", pageId: "1", at: "2026-12-04T10:00:00.000Z", wroteAs: "user" as const, verdict: "BLOCK", recordId: "r1" };
    vi.mocked(getPackageRef).mockResolvedValueOnce(ref);
    expect((await getPanel("MOC-13", ctx)).mocPackage).toEqual(ref);
  });

  it("a store outage hides the link but not the verdict", async () => {
    property = change("change-1");
    vi.mocked(getPackageRef).mockRejectedValueOnce(new Error("kvs down"));
    const p = await getPanel("MOC-13", ctx);
    expect(p.mocPackage).toBeNull();
    expect(p.assessment?.status).toBe("BLOCK");
  });
});

describe("two panels opening at once", () => {
  it("record a new version of the change once, not twice", async () => {
    property = change("change-1");
    // The store's index has not caught up: both loads see an empty history.
    vi.mocked(listRecords).mockResolvedValue([]);
    await Promise.all([getPanel("MOC-13", ctx), getPanel("MOC-13", ctx)]);
    expect(new Set(records.map((r) => r.id)).size).toBe(1);
  });
});

describe("replay", () => {
  it("replays a stored entry and reports that it reproduces", async () => {
    property = change("change-1");
    await validate({ issue: { key: "MOC-13" } });
    const out = await replayRecord("MOC-13", records[0]!.id);
    expect(out).toMatchObject({ recorded: "BLOCK", reproduced: true, differences: [], todayMatches: true });
  });

  it("refuses to replay a record from another work item", async () => {
    property = change("change-1");
    await validate({ issue: { key: "MOC-13" } });
    expect(await replayRecord("MOC-99", records[0]!.id)).toHaveProperty("error");
  });

  it("says so when the plant snapshot is missing", async () => {
    property = change("change-1");
    await validate({ issue: { key: "MOC-13" } });
    plants.clear();
    expect((await replayRecord("MOC-13", records[0]!.id)) as { error: string }).toMatchObject({ error: expect.stringContaining("cannot be replayed") });
  });
});

describe("glance", () => {
  it("shows the verdict and whether approval is refused", async () => {
    property = change("change-1");
    expect(await glanceStatus("MOC-13")).toEqual({ label: "BLOCK · approval refused", type: "removed" });
    property = change("change-2");
    expect(await glanceStatus("MOC-14")).toEqual({ label: "NEEDS_MOC · may be approved", type: "inprogress" });
    property = undefined;
    expect(await glanceStatus("MOC-1")).toEqual({ label: "No change recorded", type: "default" });
  });

  // Written over REST: 20 °C highest against L-101's 25 °C closed in. The gate refused it, while the
  // glance and every panel load after the first said it may be approved.
  it("refuses what the gate refuses: a highest temperature below the closed-in one", async () => {
    property = { assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true, maxTemperature: { value: 20, unit: "degC", source: "USER" } } };
    expect(await validate({ issue: { key: "MOC-30" } })).toMatchObject({ result: false });
    for (let load = 0; load < 2; load++) {
      expect((await getPanel("MOC-30", ctx)).assessment).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    }
    expect(await glanceStatus("MOC-30")).toEqual({ label: "NEEDS_DATA · approval refused", type: "moved" });
  });
});

describe("glance when the check cannot run", () => {
  it("is a neutral lozenge that says approval is refused, matching the validator", async () => {
    read.mockRejectedValue(new Error("could not read MOC-3 (HTTP 503)"));
    const g = await glance({ extension: { issue: { key: "MOC-3" } } });
    expect(g).toEqual({ status: { type: "lozenge", value: { label: GLANCE_FAILED, type: "default" } } });
    const v = await validate({ issue: { key: "MOC-3" }, transition: { from: { id: "1" }, to: { id: "2" } } } as never);
    expect(v.result).toBe(false);
  });
});
