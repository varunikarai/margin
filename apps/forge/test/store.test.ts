import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  /** The shared app properties, as appStore.ts keeps them. */
  shared: new Map<string, unknown>(),
  /** One installation's Forge storage, from before the shared store. */
  legacyKv: new Map<string, unknown>(),
  legacyRuns: [] as unknown[],
  kvWrites: 0,
}));

vi.mock("../backend/appStore.ts", () => ({
  putJson: vi.fn(async (k: string, v: unknown) => {
    h.shared.set(k, structuredClone(v));
  }),
  getJson: vi.fn(async (k: string) => structuredClone(h.shared.get(k))),
  hasKey: vi.fn(async (k: string) => h.shared.has(k)),
  listKeys: vi.fn(async (p: string) => [...h.shared.keys()].filter((k) => k.startsWith(p))),
}));
vi.mock("@forge/kvs", () => {
  const write = async () => {
    h.kvWrites++;
  };
  return {
    Sort: { DESC: "DESC" },
    kvs: {
      get: async (k: string) => h.legacyKv.get(k),
      set: write,
      entity: () => ({
        set: write,
        get: async (id: string) => {
          const r = (h.legacyRuns as { id: string }[]).find((x) => x.id === id);
          return r ? { record: r } : undefined;
        },
        query: () => {
          let issue = "";
          const q = {
            index: (_n: string, o: { partition: string[] }) => {
              issue = o.partition[0] ?? "";
              return q;
            },
            sort: () => q,
            limit: () => q,
            getMany: async () => ({
              results: (h.legacyRuns as { issueKey: string }[]).filter((r) => r.issueKey === issue).map((r) => ({ value: { record: r } })),
            }),
          };
          return q;
        },
      }),
    },
  };
});

import type { VerdictRecord } from "../backend/core/history.ts";
import { getPackageRef, getPlantSnapshot, getRecord, listRecords, runKey, saveRecord, savePackageRef } from "../backend/store.ts";

function rec(id: string, issueKey: string, at: string, plantHash = "p1"): VerdictRecord {
  return {
    id,
    issueKey,
    at,
    surface: "check_change",
    actor: {},
    change: { assetTag: "P-101" },
    changeHash: "c",
    plantHash,
    engineVersion: "0.1.0",
    status: "PASS",
    allowed: true,
    headline: id,
    limits: [],
    checks: [],
  };
}

const plant = [{ tag: "P-101" }] as never;

beforeEach(() => {
  h.shared.clear();
  h.legacyKv.clear();
  h.legacyRuns.length = 0;
  h.kvWrites = 0;
});

describe("verdict store", () => {
  it("keys each run by work item and time, so keys sort by time", () => {
    expect(runKey(rec("r1", "MOC-14", "2026-12-04T08:04:05.006Z"))).toBe("margin.run.MOC-14.20261204080405006.r1");
  });

  it("stores the run and the plant data in the shared store, never in Forge storage", async () => {
    await saveRecord(rec("r1", "MOC-14", "2026-12-04T08:04:00.000Z"), plant);
    await saveRecord(rec("r2", "MOC-14", "2026-12-04T08:05:00.000Z"), plant);
    expect([...h.shared.keys()].filter((k) => k.startsWith("margin.plant."))).toEqual(["margin.plant.p1"]);
    expect(h.kvWrites).toBe(0);
    expect(await getPlantSnapshot("p1")).toEqual(plant);
  });

  it("lists one work item's runs newest first, whichever surface stored them", async () => {
    await saveRecord(rec("old", "MOC-14", "2026-12-04T08:00:00.000Z"), plant);
    await saveRecord(rec("mcp", "MOC-14", "2026-12-04T08:18:00.000Z"), plant);
    await saveRecord(rec("panel", "MOC-14", "2026-12-04T08:09:00.000Z"), plant);
    await saveRecord(rec("other", "MOC-1", "2026-12-04T09:00:00.000Z"), plant);
    expect((await listRecords("MOC-14")).map((r) => r.id)).toEqual(["mcp", "panel", "old"]);
    expect((await listRecords("MOC-14", 2)).map((r) => r.id)).toEqual(["mcp", "panel"]);
    expect((await listRecords("MOC-1")).map((r) => r.id)).toEqual(["other"]);
  });

  it("keeps showing runs recorded in Forge storage before the shared store, once each", async () => {
    h.legacyRuns.push(rec("legacy", "MOC-14", "2026-12-03T10:00:00.000Z"), rec("both", "MOC-14", "2026-12-04T07:00:00.000Z"));
    await saveRecord(rec("new", "MOC-14", "2026-12-04T08:00:00.000Z"), plant);
    await saveRecord(rec("both", "MOC-14", "2026-12-04T07:00:00.000Z"), plant);
    expect((await listRecords("MOC-14")).map((r) => r.id)).toEqual(["new", "both", "legacy"]);
  });

  it("finds one run by id, in the shared store or in the older Forge storage", async () => {
    await saveRecord(rec("r1", "MOC-14", "2026-12-04T08:00:00.000Z"), plant);
    h.legacyRuns.push(rec("legacy", "MOC-14", "2026-12-03T10:00:00.000Z"));
    expect((await getRecord("r1", "MOC-14"))?.id).toBe("r1");
    expect((await getRecord("r1"))?.id).toBe("r1");
    expect(await getRecord("r1", "MOC-1")).toBeUndefined();
    expect((await getRecord("legacy", "MOC-14"))?.id).toBe("legacy");
  });

  it("replays against plant data from before the shared store", async () => {
    h.legacyKv.set("plant:old", plant);
    expect(await getPlantSnapshot("old")).toEqual(plant);
    expect(await getPlantSnapshot("none")).toBeUndefined();
  });

  it("keeps the package link in the shared store and still reads an older one", async () => {
    h.legacyKv.set("package:MOC-13", { url: "old", at: "2026-12-03T00:00:00.000Z" });
    expect((await getPackageRef("MOC-13"))?.url).toBe("old");
    await savePackageRef("MOC-14", { url: "new", title: "t", pageId: "1", at: "2026-12-04T08:18:00.000Z", wroteAs: "user", verdict: "NEEDS_MOC", recordId: "r" });
    expect((await getPackageRef("MOC-14"))?.url).toBe("new");
    expect(h.kvWrites).toBe(0);
  });
});
