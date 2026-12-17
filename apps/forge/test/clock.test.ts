import { beforeEach, describe, expect, it, vi } from "vitest";

// Jira is the only I/O: the project search, and the app properties (faked in
// memory under the real appStore.ts). The verdict history store is mocked so
// a test can show the clock never writes to it.
const h = vi.hoisted(() => {
  class JiraError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  return {
    JiraError,
    /** Jira's app properties, as JSON text per key. */
    props: new Map<string, string>(),
    /** What the project search returns, and the calls it got. */
    issues: [] as { key: string; fields: unknown; properties: Record<string, unknown> }[],
    searches: [] as { path: string; as?: string }[],
    failSearch: undefined as string | undefined,
    failRead: undefined as string | undefined,
  };
});

vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));
vi.mock("@forge/resolver", () => ({ default: class { define() {} getDefinitions() { return {}; } } }));
vi.mock("../backend/jira.ts", () => ({
  JiraError: h.JiraError,
  readChangeProperty: vi.fn(),
  writeChangeProperty: vi.fn(),
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown; as?: string } = {}) => {
    if (path.value.startsWith("/rest/api/3/search/jql")) {
      if (h.failSearch) throw new Error(h.failSearch);
      h.searches.push({ path: path.value, as: init.as });
      return { status: 200, body: { issues: h.issues, isLast: true } };
    }
    const prefix = "/rest/forge/1/app/properties/";
    if (path.value.startsWith(prefix)) {
      const key = path.value.slice(prefix.length);
      if (init.method === "PUT") {
        h.props.set(key, JSON.stringify(init.body));
        return { status: 200, body: undefined };
      }
      if (h.failRead) throw new Error(h.failRead);
      const v = h.props.get(key);
      if (v === undefined) throw new h.JiraError("not found", 404);
      return { status: 200, body: { key, value: v } };
    }
    throw new Error(`unexpected Jira call ${path.value}`);
  }),
}));
vi.mock("../backend/store.ts", () => ({ listRecords: vi.fn(async () => []), saveRecord: vi.fn(), getPackageRef: vi.fn(async () => undefined) }));

import { saveRecord } from "../backend/store.ts";
import { CLOCK_KEY, lastClockRun, run, runClock } from "../backend/clock.ts";
import { clockRun, overdueFlag } from "../backend/core/clock.ts";
import { getExplorer } from "../backend/explorer.ts";
import { clockFlag } from "../backend/resolvers.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";

const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const NOW = new Date("2026-12-05T06:00:00Z");
const plant = loadPlant();
const overdue = change("change-5"); // E-101 temporary until 2026-12-01
const inPeriod = { ...overdue, expiry: "2026-12-31" };
const noEnd = { assetTag: "E-101", type: "temporary", newSpec: { notes: "bypass" } };
const unreadable = { assetTag: "E-101", type: "temporary", expiry: "2026-12-01", newSpec: {} };
// Stored over REST: the engine overflows to Infinity on it and throws (not an input error).
const overflow = { assetTag: "P-101", type: "temporary", expiry: "2026-12-31", newSpec: { speed: { value: 1e308, unit: "rpm", source: "USER" } } };
const issue = (key: string, category = "indeterminate") => ({ key, summary: key, statusName: category === "done" ? "Closed" : "Implemented (PSSR)", statusCategory: category });
const searchIssue = (key: string, raw: unknown, category = "indeterminate") => ({
  key,
  fields: { summary: key, status: { name: "Implemented (PSSR)", statusCategory: { key: category } } },
  properties: raw === undefined ? {} : { "margin.change": raw },
});

beforeEach(() => {
  h.props.clear();
  h.issues = [];
  h.searches = [];
  h.failSearch = undefined;
  h.failRead = undefined;
  vi.mocked(saveRecord).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("clockRun", () => {
  const items = [
    { issue: issue("MOC-5"), raw: overdue },
    { issue: issue("MOC-6"), raw: inPeriod },
    { issue: issue("MOC-7"), raw: noEnd },
    { issue: issue("MOC-8"), raw: unreadable },
    { issue: issue("MOC-9", "done"), raw: overdue },
    { issue: issue("MOC-1"), raw: change("change-1") },
    { issue: issue("MOC-2"), raw: undefined },
  ];

  it("runs C4 on every open temporary change and lists the overdue ones with C4's line", () => {
    const r = clockRun("MOC", items, plant, NOW);
    expect(r.at).toBe(NOW.toISOString());
    expect(r.checked).toBe(4);
    expect(r.overdue).toEqual([
      { key: "MOC-5", tag: "E-101", expiry: "2026-12-01", line: expect.stringMatching(/4 days overdue\.$/) as unknown as string },
    ]);
    expect(r.noEnd.map((e) => e.key)).toEqual(["MOC-7"]);
    expect(r.unreadable).toEqual([{ key: "MOC-8", reason: expect.stringContaining("newSpec is empty") as unknown as string }]);
    expect(r.truncated).toBe(false);
  });

  it("lists a change the engine cannot compute as unreadable and still flags the others", () => {
    expect(() => checkRaw("MOC-4", overflow, plant, NOW)).toThrow(/Non-finite/);
    const r = clockRun("MOC", [{ issue: issue("MOC-4"), raw: overflow }, { issue: issue("MOC-5"), raw: overdue }], plant, NOW);
    expect(r.overdue.map((e) => e.key)).toEqual(["MOC-5"]);
    expect(r.unreadable).toEqual([{ key: "MOC-4", reason: expect.stringMatching(/^MOC-4: the check could not run: .*Non-finite/) as unknown as string }]);
    expect(r.checked).toBe(2);
  });

  it("uses C4's rule as it is: overdue from the end of the expiry day, UTC+14:00 with no site offset set", () => {
    const at = (iso: string) => clockRun("MOC", [{ issue: issue("MOC-5"), raw: overdue }], plant, new Date(iso)).overdue.length;
    expect(at("2026-12-01T09:59:59.998Z")).toBe(0);
    expect(at("2026-12-01T09:59:59.999Z")).toBe(1);
  });

  it("says which item the last run flagged", () => {
    const r = clockRun("MOC", items, plant, NOW);
    expect(overdueFlag(r, "MOC-5")).toEqual({ at: NOW.toISOString(), line: r.overdue[0]!.line });
    expect(overdueFlag(r, "MOC-6")).toBeUndefined();
    expect(overdueFlag(undefined, "MOC-5")).toBeUndefined();
  });
});

describe("runClock (the scheduled trigger)", () => {
  it("searches the open items of the MOC project as the app and stores the run in an app property", async () => {
    h.issues = [searchIssue("MOC-5", overdue), searchIssue("MOC-6", inPeriod)];
    const r = await runClock(NOW);
    expect(h.searches).toHaveLength(1);
    expect(h.searches[0]!.as).toBe("app");
    expect(h.searches[0]!.path).toContain('project = "MOC" AND statusCategory != Done ORDER BY created DESC');
    expect(r.overdue.map((o) => o.key)).toEqual(["MOC-5"]);
    expect(JSON.parse(h.props.get(CLOCK_KEY)!)).toEqual({ v: r });
    expect(await lastClockRun()).toEqual(r);
  });

  it("never records the run as a verdict", async () => {
    h.issues = [searchIssue("MOC-5", overdue)];
    await runClock(NOW);
    expect(saveRecord).not.toHaveBeenCalled();
    expect([...h.props.keys()]).toEqual([CLOCK_KEY]);
  });

  it("a failed run is logged and thrown, and leaves the last run in place", async () => {
    h.issues = [searchIssue("MOC-5", overdue)];
    const first = await runClock(NOW);
    h.failSearch = "GET /rest/api/3/search/jql → HTTP 503";
    await expect(run()).rejects.toThrow("HTTP 503");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("c4-clock: Error: GET /rest/api/3/search/jql → HTTP 503"));
    expect(await lastClockRun()).toEqual(first);
  });

  it("before the first run there is no flag", async () => {
    expect(await lastClockRun()).toBeUndefined();
  });
});

describe("the Explorer's verdict", () => {
  it("is the gate's: a highest temperature below the closed-in one is refused", async () => {
    h.issues = [searchIssue("MOC-30", { assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true, maxTemperature: { value: 20, unit: "degC", source: "USER" } } })];
    const p = await getExplorer(NOW);
    expect(p.rows[0]!.verdict).toMatchObject({ status: "NEEDS_DATA", allowed: false });
  });
});

describe("overdue in the Explorer and the panel", () => {
  it("the Explorer shows the flag on the row and the last run above the table", async () => {
    h.issues = [searchIssue("MOC-5", overdue), searchIssue("MOC-6", inPeriod)];
    await runClock(NOW);
    const p = await getExplorer(NOW);
    const [five, six] = p.rows;
    expect(five).toMatchObject({ key: "MOC-5", overdue: true, flagged: { at: NOW.toISOString() } });
    expect(six!.flagged).toBeUndefined();
    expect(p.clock).toEqual({ at: NOW.toISOString(), checked: 2, overdue: 1 });
    expect(p.counts.overdue).toBe(1);
  });

  it("the Explorer shows a change the engine cannot compute as NEEDS_DATA on its row and lists the rest", async () => {
    h.issues = [searchIssue("MOC-4", overflow), searchIssue("MOC-5", overdue)];
    const p = await getExplorer(NOW);
    // Sorted worst verdict first: the overdue MOC-5 (BLOCK) before MOC-4 (NEEDS_DATA).
    expect(p.rows.map((r) => r.key)).toEqual(["MOC-5", "MOC-4"]);
    expect(p.rows[1]).toMatchObject({ key: "MOC-4", verdict: { status: "NEEDS_DATA", allowed: false }, refused: true });
    expect(p.rows[1]!.verdict!.headline).toMatch(/^MOC-4: the check could not run: .*Non-finite/);
    expect(p.rows[0]!.overdue).toBe(true);
  });

  it("the Explorer still loads when the clock cannot be read", async () => {
    h.issues = [searchIssue("MOC-5", overdue)];
    h.failRead = "HTTP 500";
    const p = await getExplorer(NOW);
    expect(p.rows[0]!.overdue).toBe(true);
    expect(p.rows[0]!.flagged).toBeUndefined();
    expect(p.clock).toBeNull();
    expect(p.warnings).toContain("The daily C4 clock's last run could not be read: HTTP 500");
  });

  it("the panel shows the flag, and says when C4 computed now no longer agrees", async () => {
    h.issues = [searchIssue("MOC-5", overdue)];
    await runClock(NOW);
    expect(await clockFlag("MOC-5", checkRaw("MOC-5", overdue, plant, NOW))).toMatchObject({ at: NOW.toISOString(), stillOverdue: true });
    // The end date was extended after this morning's run.
    expect(await clockFlag("MOC-5", checkRaw("MOC-5", inPeriod, plant, NOW))).toMatchObject({ stillOverdue: false });
    expect(await clockFlag("MOC-6", null)).toBeNull();
  });

  it("an unreadable clock only hides the flag in the panel", async () => {
    h.failRead = "HTTP 500";
    expect(await clockFlag("MOC-5", null)).toBeNull();
  });
});
