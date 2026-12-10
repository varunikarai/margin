import { beforeEach, describe, expect, it, vi } from "vitest";

// listRecords keeps a copy of an item's history in this installation's Forge
// storage. These tests hold it to the panel's rule: whatever the copy holds,
// the records returned are the same, byte for byte, as reading everything
// from the stores (the code before the copy, kept below as `reference`).

const h = vi.hoisted(() => ({
  /** The shared app properties. Values pass through JSON, as Jira stores them. */
  shared: new Map<string, string>(),
  /** Keys the listing names whose value cannot be read (a write cut off part way). */
  dangling: new Set<string>(),
  /** Runs in the older Forge storage, as JSON. */
  legacy: [] as string[],
  /** This installation's Forge storage (the cached copies). */
  kv: new Map<string, unknown>(),
  calls: { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 },
  failKv: false,
}));

vi.mock("../backend/appStore.ts", () => ({
  putJson: vi.fn(async (k: string, v: unknown) => {
    h.shared.set(k, JSON.stringify(v));
  }),
  getJson: vi.fn(async (k: string) => {
    h.calls.get++;
    const v = h.dangling.has(k) ? undefined : h.shared.get(k);
    return v === undefined ? undefined : JSON.parse(v);
  }),
  hasKey: vi.fn(async (k: string) => h.shared.has(k)),
  listKeys: vi.fn(async (p: string) => {
    h.calls.list++;
    return [...h.shared.keys(), ...h.dangling].filter((k) => k.startsWith(p));
  }),
}));

vi.mock("@forge/kvs", () => ({
  Sort: { DESC: "DESC" },
  kvs: {
    get: async (k: string) => {
      h.calls.kvGet++;
      if (h.failKv) throw new Error("storage unavailable");
      const v = h.kv.get(k);
      return v === undefined ? undefined : structuredClone(v);
    },
    set: async (k: string, v: unknown) => {
      h.calls.kvSet++;
      if (h.failKv) throw new Error("storage unavailable");
      h.kv.set(k, structuredClone(v));
    },
    entity: () => ({
      get: async () => undefined,
      query: () => {
        let issue = "";
        let n = Infinity;
        const q = {
          index: (_n: string, o: { partition: string[] }) => {
            issue = o.partition[0] ?? "";
            return q;
          },
          sort: () => q,
          limit: (l: number) => {
            n = l;
            return q;
          },
          getMany: async () => {
            h.calls.legacy++;
            const runs = h.legacy.map((s) => JSON.parse(s) as { issueKey: string; at: string });
            const mine = runs.filter((r) => r.issueKey === issue).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
            return { results: mine.slice(0, n).map((r) => ({ value: { record: r } })) };
          },
        };
        return q;
      },
    }),
  },
}));

import { getJson, listKeys } from "../backend/appStore.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { type VerdictRecord, buildRecord } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { listRecords, runKey } from "../backend/store.ts";
import { stopwatch } from "../backend/timing.ts";
import { kvs, Sort } from "@forge/kvs";

/** listRecords as it was before the cached copy: every run read from the stores. */
async function reference(issueKey: string, limit = 50): Promise<VerdictRecord[]> {
  const keys = (await listKeys(`margin.run.${issueKey}.`)).sort().reverse().slice(0, limit);
  const [shared, legacyPage] = await Promise.all([
    Promise.all(keys.map((k) => getJson<VerdictRecord>(k))),
    kvs
      .entity<{ record: VerdictRecord }>("verdict")
      .query()
      .index("by-issue", { partition: [issueKey] })
      .sort(Sort.DESC)
      .limit(limit)
      .getMany(),
  ]);
  const legacy = legacyPage.results.map((r) => r.value.record);
  const byId = new Map<string, VerdictRecord>();
  for (const r of [...shared, ...legacy]) if (r && !byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

const plant = loadPlant();
const changes = DEMO_CHANGES.map((d) => d.change);

/** A real record: the engine's verdict and arithmetic for a demo change. */
function rec(id: string, issueKey: string, at: string, i = 0): VerdictRecord {
  const change = changes[i % changes.length]!;
  const r = buildRecord({
    id,
    issueKey,
    surface: i % 2 ? "panel-view" : "check_change",
    actor: i % 3 ? { accountId: `acc-${i}` } : {},
    raw: change,
    assessment: checkRaw(issueKey, change, plant),
    plant,
    transition: i % 4 ? undefined : { from: "Draft", to: "Approved" },
  } as never);
  return { ...r, at };
}

function store(r: VerdictRecord) {
  h.shared.set(runKey(r), JSON.stringify(r));
}

/** A small deterministic random source, so a failing sequence can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 8, 0) + minute * 60_000 + (minute % 7)).toISOString();

beforeEach(() => {
  h.shared.clear();
  h.dangling.clear();
  h.legacy.length = 0;
  h.kv.clear();
  h.calls = { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 };
  h.failKv = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const same = async (key: string, limit?: number) => {
  const got = await listRecords(key, limit);
  const want = await reference(key, limit);
  expect(JSON.stringify(got)).toBe(JSON.stringify(want));
  return got;
};

describe("the history's cached copy", () => {
  it("returns the same records, byte for byte, cold and warm", async () => {
    for (let i = 0; i < 18; i++) store(rec(`r${i}`, "MOC-13", at(i * 10), i));
    for (let i = 0; i < 3; i++) h.legacy.push(JSON.stringify(rec(`old${i}`, "MOC-13", at(-100 + i), i)));
    h.legacy.push(JSON.stringify(rec("r3", "MOC-13", at(30), 3))); // also in the shared store: shown once
    const cold = await same("MOC-13");
    expect(cold).toHaveLength(21);
    const warm = await same("MOC-13");
    expect(JSON.stringify(warm)).toBe(JSON.stringify(cold));
  });

  it("reads only the listing and the copy once warm: 2 calls instead of 20 for 18 runs", async () => {
    for (let i = 0; i < 18; i++) store(rec(`r${i}`, "MOC-13", at(i), i));
    h.legacy.push(JSON.stringify(rec("old", "MOC-13", at(-5))));

    h.calls = { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 };
    await reference("MOC-13");
    expect(h.calls).toMatchObject({ list: 1, get: 18, legacy: 1 }); // before: 20 reads

    await listRecords("MOC-13"); // first load fills the copy
    h.calls = { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 };
    await listRecords("MOC-13");
    expect(h.calls).toEqual({ list: 1, get: 0, legacy: 0, kvGet: 1, kvSet: 0 }); // after: 2 reads, no write

    store(rec("new", "MOC-13", at(99), 5));
    h.calls = { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 };
    const after = await same("MOC-13");
    expect(after[0]!.id).toBe("new");
    // listRecords: listing + copy + the one new run + one write; then the reference's 21 reads.
    expect(h.calls.kvSet).toBe(1);
    expect(h.calls.get).toBe(1 + 19);
  });

  it("starts the older storage's read with the listing, not after it", async () => {
    store(rec("r1", "MOC-13", at(1)));
    let listed = false;
    let legacyBeforeListing = false;
    vi.mocked(listKeys).mockImplementationOnce(async (p: string) => {
      await new Promise((r) => setTimeout(r, 5));
      listed = true;
      return [...h.shared.keys()].filter((k) => k.startsWith(p));
    });
    const spy = vi.spyOn(kvs, "entity").mockImplementation((() => ({
      query: () => {
        legacyBeforeListing = !listed;
        const q = { index: () => q, sort: () => q, limit: () => q, getMany: async () => ({ results: [] }) };
        return q;
      },
    })) as never);
    await listRecords("MOC-13");
    spy.mockRestore();
    expect(legacyBeforeListing).toBe(true);
  });

  it("stays the same over a long random run of new runs, lost runs, cut-off writes and other limits", async () => {
    const next = rng(20261210);
    const items = ["MOC-13", "MOC-14", "MOC-1"];
    let n = 0;
    for (let step = 0; step < 400; step++) {
      const item = items[Math.floor(next() * items.length)]!;
      const roll = next();
      if (roll < 0.35) {
        store(rec(`s${n}`, item, at(Math.floor(next() * 5000)), n));
        n++;
      } else if (roll < 0.4) {
        h.legacy.push(JSON.stringify(rec(`l${n}`, item, at(-Math.floor(next() * 500)), n)));
        n++;
        h.kv.clear(); // the older storage only ever held runs from before the copy existed
      } else if (roll < 0.45) {
        const mine = [...h.shared.keys()].filter((k) => k.startsWith(`margin.run.${item}.`));
        if (mine.length) h.shared.delete(mine[Math.floor(next() * mine.length)]!);
      } else if (roll < 0.5) {
        h.dangling.add(runKey({ issueKey: item, at: at(Math.floor(next() * 5000)), id: `cut${n++}` }));
      } else if (roll < 0.52) {
        h.dangling.clear();
      } else {
        const limits = [50, 50, 50, 2, 10, 60];
        await same(item, limits[Math.floor(next() * limits.length)]);
      }
    }
    for (const item of items) await same(item);
  });

  it("holds at most the newest 50 runs, and is not used for a longer list", async () => {
    for (let i = 0; i < 70; i++) store(rec(`r${i}`, "MOC-13", at(i), i));
    await same("MOC-13");
    await same("MOC-13", 60);
    h.calls = { list: 0, get: 0, legacy: 0, kvGet: 0, kvSet: 0 };
    await listRecords("MOC-13", 60);
    expect(h.calls).toMatchObject({ get: 60, kvGet: 0, kvSet: 0 });
  });

  it("is only slower, never wrong, when Forge storage cannot be read or written", async () => {
    for (let i = 0; i < 5; i++) store(rec(`r${i}`, "MOC-13", at(i), i));
    await same("MOC-13");
    h.failKv = true;
    await same("MOC-13");
    store(rec("r9", "MOC-13", at(50)));
    await same("MOC-13");
  });

  it("ignores a copy in another shape", async () => {
    for (let i = 0; i < 3; i++) store(rec(`r${i}`, "MOC-13", at(i), i));
    h.kv.set("history-cache:MOC-13", { v: 0, runs: {} });
    await same("MOC-13");
  });

  it("keeps the stopwatch's step names, so the panel's log line still reads the same way", async () => {
    store(rec("r1", "MOC-13", at(1)));
    const sw = stopwatch();
    await listRecords("MOC-13", 50, sw);
    expect(sw.line()).toMatch(/cache \d+/);
    expect(sw.line()).toMatch(/keys \d+/);
    expect(sw.line()).toMatch(/legacy \d+/);
    expect(sw.line()).toMatch(/records \d+/);
  });
});
