import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Jira (the project search, the change property) and the history store are the only I/O.
vi.mock("@forge/resolver", () => ({ default: class { define() {} getDefinitions() { return {}; } } }));
vi.mock("../backend/jira.ts", () => ({ jiraJson: vi.fn(), readChangeProperty: vi.fn(), writeChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ listRecords: vi.fn(), saveRecord: vi.fn() }));
vi.mock("../backend/clock.ts", () => ({ lastClockRun: vi.fn(async () => undefined) }));

import { jiraJson, readChangeProperty, writeChangeProperty } from "../backend/jira.ts";
import { listRecords, saveRecord } from "../backend/store.ts";
import { getExplorer } from "../backend/explorer.ts";
import { MAX_ITEMS, mocProjectKey, projectItems } from "../backend/project.ts";
import { type ExplorerIssue, type ExplorerRow, countRows, explorerRow, matches, sortRows } from "../backend/core/explorer.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { governingLimit } from "../backend/core/governing.ts";
import { approvalState, buildRecord, changeHash, hashOf, type VerdictRecord } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMap } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import type { Assessment, LimitLine } from "../backend/core/verdict.ts";

const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const NOW = new Date("2026-12-05T06:00:00Z");
const plant = loadPlant();
const issue = (key: string, category = "indeterminate", statusName = "Technical review"): ExplorerIssue => ({
  key,
  summary: `summary of ${key}`,
  statusName,
  statusCategory: category,
});
const none = { changeEdited: false, plantChanged: false };

function approvedRecord(key: string, raw: unknown): VerdictRecord {
  return buildRecord({ issueKey: key, raw, plant, assessment: checkRaw(key, raw, plant, NOW), surface: "validator", actor: { accountId: "acc-ravi" } });
}

describe("explorer rows", () => {
  it("shows a refused permanent change with its equipment and verdict", () => {
    const raw = change("change-1");
    const r = explorerRow(issue("MOC-1"), raw, checkRaw("MOC-1", raw, plant, NOW), none);
    expect(r).toMatchObject({
      key: "MOC-1",
      url: "/browse/MOC-1",
      tag: "P-101",
      changeType: "permanent",
      expiry: null,
      verdict: { status: "BLOCK", allowed: false },
      approval: "not-approved",
      refused: true,
      overdue: false,
      open: true,
    });
    expect(r.clock).toBeUndefined();
  });

  it("flags an open temporary change past its end as overdue, with C4's own line", () => {
    const raw = change("change-5");
    const r = explorerRow(issue("MOC-5"), raw, checkRaw("MOC-5", raw, plant, NOW), none);
    expect(r).toMatchObject({ changeType: "temporary", expiry: "2026-12-01", overdue: true, refused: true, tag: "E-101" });
    expect(r.clock).toMatch(/4 days overdue\.$/);
  });

  it("does not call a closed temporary change overdue", () => {
    const raw = change("change-5");
    const r = explorerRow(issue("MOC-5", "done", "Closed"), raw, checkRaw("MOC-5", raw, plant, NOW), none);
    expect(r.open).toBe(false);
    expect(r.overdue).toBe(false);
  });

  it("a temporary change inside its period is not overdue", () => {
    const raw = { ...change("change-5"), expiry: "2026-12-31" };
    const r = explorerRow(issue("MOC-7"), raw, checkRaw("MOC-7", raw, plant, NOW), none);
    expect(r.overdue).toBe(false);
    expect(r.clock).toMatch(/days left\.$/);
  });

  it("an item with no change is listed, not refused", () => {
    const r = explorerRow(issue("MOC-9", "new", "Draft"), undefined, null, undefined);
    expect(r).toMatchObject({ tag: null, changeType: null, verdict: null, refused: false, overdue: false, approval: "unknown" });
  });

  it("a change of an unknown type is listed as unreadable and refused", () => {
    const raw = { ...change("change-1"), type: "temp" };
    const r = explorerRow(issue("MOC-8"), raw, checkRaw("MOC-8", raw, plant, NOW), none);
    expect(r.changeType).toBeNull();
    expect(r.verdict?.status).toBe("NEEDS_DATA");
    expect(r.refused).toBe(true);
  });

  it("reads the approval state from the history", () => {
    const raw = change("change-2");
    const rec = approvedRecord("MOC-2", raw);
    const a = checkRaw("MOC-2", raw, plant, NOW);
    const approved = explorerRow(issue("MOC-2"), raw, a, approvalState([rec], changeHash(raw), hashOf(plant)));
    expect(approved).toMatchObject({ approval: "approved", approvedAt: rec.at, refused: false });
    const edited = { ...raw, newSpec: { impellerDiameter: { value: 262, unit: "mm" } } };
    const r = explorerRow(issue("MOC-2"), edited, checkRaw("MOC-2", edited, plant, NOW), approvalState([rec], changeHash(edited), hashOf(plant)));
    expect(r.approval).toBe("edited");
  });

  it("says an approval was made on older plant data when the register changed under it", () => {
    const raw = change("change-2");
    const rec = approvedRecord("MOC-2", raw);
    // A register import lowers E-102 from 16 to 10 barg: P-102 at 260 mm (10.80 barg) now checks BLOCK.
    const imported = plant.map((e) =>
      e.tag === "E-102" ? { ...e, design: { ...e.design, designPressure: { value: 10, unit: "barg", source: "DATASHEET" as const } } } : e,
    );
    const now = checkRaw("MOC-2", raw, imported, NOW);
    expect(now.status).toBe("BLOCK");
    const r = explorerRow(issue("MOC-2"), raw, now, approvalState([rec], changeHash(raw), hashOf(imported)));
    expect(r).toMatchObject({ approval: "plant-changed", approvedAt: rec.at, refused: true });
    // An edit after approval still reads as edited, as on the panel.
    const edited = { ...raw, newSpec: { impellerDiameter: { value: 262, unit: "mm" } } };
    const e = explorerRow(issue("MOC-2"), edited, checkRaw("MOC-2", edited, imported, NOW), approvalState([rec], changeHash(edited), hashOf(imported)));
    expect(e.approval).toBe("edited");
  });

  it("filters and counts", () => {
    const rows = [
      explorerRow(issue("MOC-1"), change("change-1"), checkRaw("MOC-1", change("change-1"), plant, NOW), none),
      explorerRow(issue("MOC-2", "done", "Closed"), change("change-3"), checkRaw("MOC-2", change("change-3"), plant, NOW), none),
      explorerRow(issue("MOC-5"), change("change-5"), checkRaw("MOC-5", change("change-5"), plant, NOW), none),
      explorerRow(issue("MOC-9"), undefined, null, undefined),
    ];
    expect(countRows(rows)).toEqual({ all: 4, open: 3, refused: 2, overdue: 1 });
    expect(rows.filter((r) => matches(r, "overdue")).map((r) => r.key)).toEqual(["MOC-5"]);
  });
});

// ---- the resolver, with the search and the store mocked ----

type SearchIssue = { key: string; fields: unknown; properties?: Record<string, unknown> };
const searchIssue = (key: string, raw: unknown, category = "indeterminate"): SearchIssue => ({
  key,
  fields: { summary: `summary of ${key}`, status: { name: category === "done" ? "Closed" : "Technical review", statusCategory: { key: category } } },
  properties: raw === undefined ? {} : { "margin.change": raw },
});
const search = vi.mocked(jiraJson);
let records: VerdictRecord[];

function pages(...ps: { issues: SearchIssue[]; nextPageToken?: string; isLast?: boolean }[]) {
  let i = 0;
  search.mockImplementation((async () => ({ status: 200, body: ps[i++] ?? { issues: [], isLast: true } })) as never);
}

beforeEach(() => {
  records = [];
  search.mockReset();
  vi.mocked(readChangeProperty).mockReset();
  vi.mocked(saveRecord).mockReset();
  vi.mocked(writeChangeProperty).mockReset();
  vi.mocked(listRecords).mockReset();
  vi.mocked(listRecords).mockImplementation(async (k) => records.filter((r) => r.issueKey === k));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env["MARGIN_PROJECT_KEY"];
});

describe("explorer order and approval wording (design pass 2026-12-09)", () => {
  const row = (key: string, status: ExplorerRow["verdict"] extends infer V ? (V extends { status: infer S } ? S : never) | null : never): ExplorerRow => ({
    ...explorerRow(issue(key), undefined, null, undefined),
    verdict: status ? { status, allowed: status === "PASS" || status === "NEEDS_MOC", headline: "" } : null,
  });

  it("puts changes first, worst verdict first, then items with no change, each by number", () => {
    const rows = [row("MOC-21", null), row("MOC-20", null), row("MOC-19", null), row("MOC-14", "PASS"), row("MOC-13", "NEEDS_MOC"),
      row("MOC-12", "NEEDS_DATA"), row("MOC-11", "BLOCK"), row("MOC-3", "BLOCK"), row("MOC-2", null), row("MOC-1", null)];
    expect(sortRows(rows).map((r) => r.key)).toEqual(["MOC-3", "MOC-11", "MOC-12", "MOC-13", "MOC-14", "MOC-1", "MOC-2", "MOC-19", "MOC-20", "MOC-21"]);
    expect(rows[0]!.key).toBe("MOC-21");
  });

  it("puts a closed change under every open one, and above the items with no change", () => {
    const closed = (r: ExplorerRow): ExplorerRow => ({ ...r, open: false });
    const rows = [row("MOC-1", null), closed(row("MOC-2", "PASS")), closed(row("MOC-3", "BLOCK")), row("MOC-4", "PASS"), row("MOC-5", "BLOCK"), closed(row("MOC-6", null))];
    expect(sortRows(rows).map((r) => r.key)).toEqual(["MOC-5", "MOC-4", "MOC-3", "MOC-2", "MOC-1", "MOC-6"]);
  });

  it("orders numbers as numbers, not as text", () => {
    expect(sortRows([row("MOC-10", "BLOCK"), row("MOC-9", "BLOCK")]).map((r) => r.key)).toEqual(["MOC-9", "MOC-10"]);
  });

  it("says an approved item was moved back when it is in Draft again (MOC-14 on dev)", () => {
    const raw = change("change-2");
    const state = approvalState([approvedRecord("MOC-14", raw)], changeHash(raw), hashOf(plant));
    const at = (status: string, category: string) => explorerRow(issue("MOC-14", category, status), raw, checkRaw("MOC-14", raw, plant, NOW), state);
    expect(at("Draft", "new")).toMatchObject({ approval: "approved", movedBack: true });
    expect(at("Technical review", "indeterminate")).toMatchObject({ approval: "approved", movedBack: true });
    expect(at("Hazard review", "indeterminate").movedBack).toBe(true);
    expect(at("Approved", "indeterminate").movedBack).toBeUndefined();
    expect(at("Implemented (PSSR)", "indeterminate").movedBack).toBeUndefined();
    expect(at("Closed", "done").movedBack).toBeUndefined();
  });

  it("never says moved back without an approval on record", () => {
    const raw = change("change-2");
    const r = explorerRow(issue("MOC-4", "new", "Draft"), raw, checkRaw("MOC-4", raw, plant, NOW), none);
    expect(r.approval).toBe("not-approved");
    expect(r.movedBack).toBeUndefined();
  });
});

describe("the limit a row is read by", () => {
  const line = (l: Partial<LimitLine>): LimitLine => ({ checkId: "C2", name: "E-101 design pressure", value: 9, limit: 10, unit: "barg", exceeded: false, ...l });
  const of = (limits: LimitLine[], checks: unknown[] = []) => governingLimit({ limits, checks } as unknown as Assessment);

  it("is the first line over its limit, however little headroom the others leave", () => {
    const over = line({ value: 10.8, exceeded: true });
    expect(of([line({ value: 9.99 }), over, line({ value: 50, exceeded: true })])).toEqual(over);
  });

  it("is the refused line, not one a relief valve carries", () => {
    const refused = line({ checkId: "C6", value: 12, exceeded: true });
    const carried = line({ value: 10.8, exceeded: true, carriedBy: "PSV-101" });
    expect(of([carried, refused])).toEqual(refused);
    expect(of([line({}), carried])).toEqual(carried);
  });

  it("with none over, is the line with the least headroom for its size", () => {
    const tight = line({ value: 9.9 });
    expect(of([line({ value: 90, limit: 100 }), tight, line({ value: 1, limit: 2 })])).toEqual(tight);
    expect(of([tight, line({ value: -1, limit: 0 })])?.limit).toBe(0);
  });

  it("is null when nothing was compared with a limit (an overdue clock, an unreadable change)", () => {
    expect(of([])).toBeNull();
    for (const raw of [change("change-5"), "not a change"]) {
      expect(explorerRow(issue("MOC-5"), raw, checkRaw("MOC-5", raw, plant, NOW), none).governing).toBeNull();
    }
  });

  it("carries what its check said, so an unconfirmed estimate is not shown as within", () => {
    const raw = { ...change("change-1"), newSpec: { impellerDiameter: { value: 245, unit: "mm" } } };
    const a = checkRaw("MOC-1", raw, plant, NOW);
    expect(a.status).toBe("NEEDS_DATA");
    expect(explorerRow(issue("MOC-1"), raw, a, none).governing).toEqual({ ...a.limits[0], exceeded: false, check: { status: "NEEDS_DATA", estimate: true } });
  });
});

describe("getExplorer", () => {
  it("gives each row the panel's own map and the limit it is read by", async () => {
    pages({ issues: [searchIssue("MOC-1", change("change-1")), searchIssue("MOC-5", change("change-5")), searchIssue("MOC-9", undefined)], isLast: true });
    const row = new Map((await getExplorer(NOW)).rows.map((r) => [r.key, r]));
    const a = checkRaw("MOC-1", change("change-1"), plant, NOW);
    expect(row.get("MOC-1")!.map).toEqual(plantMap(a, plant));
    expect(row.get("MOC-1")!.map!.nodes.map((n) => n.tag)).toEqual(["P-101", "E-101", "PSV-101"]);
    expect(row.get("MOC-1")!.governing).toMatchObject({ name: "E-101 design pressure", limit: 10, exceeded: true, check: { status: "BLOCK" } });
    expect(row.get("MOC-1")!.governing!.value).toBeCloseTo(10.7968, 4);
    for (const k of ["MOC-5", "MOC-9"]) expect(row.get(k)).toMatchObject({ map: null, governing: null });
  });

  it("reads a row against the joint limit when an approved change on the same pump decides it", async () => {
    // The sample pair: each holds E-101's 10 barg alone, both at once do not.
    const inForce = searchIssue("MOC-4", change("change-4"));
    inForce.fields = { summary: "in force", status: { name: "Approved", statusCategory: { key: "indeterminate" } } };
    pages({ issues: [searchIssue("MOC-8", change("change-8")), inForce], isLast: true });
    const r = (await getExplorer(NOW)).rows.find((x) => x.key === "MOC-8")!;
    expect(r.governing).toMatchObject({ checkId: "B7", exceeded: true, check: { status: "BLOCK" } });
    expect(r.governing!.value).toBeCloseTo(10.24, 2);
    expect(r.map!.line).toContain("Together with MOC-4");
  });

  it("lists every item of the MOC project with its verdict, as the user, and records nothing", async () => {
    records.push(approvedRecord("MOC-2", change("change-2")));
    pages({ issues: [searchIssue("MOC-5", change("change-5")), searchIssue("MOC-2", change("change-2")), searchIssue("MOC-9", undefined)], isLast: true });
    const p = await getExplorer(NOW);
    expect(p.project).toBe("MOC");
    expect(p.rows.map((r) => [r.key, r.verdict?.status ?? null, r.approval])).toEqual([
      ["MOC-5", "BLOCK", "not-approved"],
      ["MOC-2", "NEEDS_MOC", "approved"],
      ["MOC-9", null, "unknown"],
    ]);
    expect(p.counts).toEqual({ all: 3, open: 3, refused: 1, overdue: 1 });
    expect(p.warnings).toEqual([]);
    const [path, init] = search.mock.calls[0]!;
    expect(decodeURIComponent((path as { value: string }).value)).toContain('jql=project = "MOC" ORDER BY created DESC');
    expect((path as { value: string }).value).toContain("properties=margin.change");
    expect(init).toEqual({ as: "user" });
    expect(saveRecord).not.toHaveBeenCalled();
    expect(writeChangeProperty).not.toHaveBeenCalled();
    expect(listRecords).not.toHaveBeenCalledWith("MOC-9");
  });

  it("returns the rows sorted: changes worst first, incidents with no change last", async () => {
    pages({ issues: [searchIssue("MOC-21", undefined), searchIssue("MOC-20", undefined), searchIssue("MOC-4", change("change-2")),
      searchIssue("MOC-3", change("change-1")), searchIssue("MOC-1", undefined)], isLast: true });
    const p = await getExplorer(NOW);
    expect(p.rows.map((r) => [r.key, r.verdict?.status ?? null])).toEqual([
      ["MOC-3", "BLOCK"], ["MOC-4", "NEEDS_MOC"], ["MOC-1", null], ["MOC-20", null], ["MOC-21", null],
    ]);
  });

  it("follows the search's page token", async () => {
    pages({ issues: [searchIssue("MOC-2", change("change-2"))], nextPageToken: "tok-2", isLast: false }, { issues: [searchIssue("MOC-1", change("change-1"))], isLast: true });
    const p = await getExplorer(NOW);
    // Both pages are read; the page then sorts them worst verdict first (MOC-1 BLOCK, MOC-2 NEEDS_MOC).
    expect(p.rows.map((r) => r.key)).toEqual(["MOC-1", "MOC-2"]);
    expect((search.mock.calls[1]![0] as { value: string }).value).toContain("nextPageToken=tok-2");
  });

  it("stops at the cap and says the list is cut short", async () => {
    const page = (n: number) => ({
      issues: Array.from({ length: 100 }, (_, i) => searchIssue(`MOC-${n * 100 + i + 1}`, undefined)),
      nextPageToken: `tok-${n + 1}`,
      isLast: false,
    });
    pages(page(0), page(1), page(2), page(3));
    const p = await getExplorer(NOW);
    expect(p.rows).toHaveLength(MAX_ITEMS);
    expect(search).toHaveBeenCalledTimes(2);
    expect(p.warnings).toEqual([`Only the newest ${MAX_ITEMS} work items in MOC are listed.`]);
  });

  it("reads the property itself when the search returns no properties", async () => {
    pages({ issues: [{ ...searchIssue("MOC-1", undefined), properties: undefined }], isLast: true });
    vi.mocked(readChangeProperty).mockResolvedValue(change("change-1"));
    const p = await getExplorer(NOW);
    expect(readChangeProperty).toHaveBeenCalledWith("MOC-1", "user");
    expect(p.rows[0]!.verdict?.status).toBe("BLOCK");
  });

  it("an unreadable history shows as unknown with a warning, and the page still loads", async () => {
    pages({ issues: [searchIssue("MOC-1", change("change-1")), searchIssue("MOC-2", change("change-2"))], isLast: true });
    vi.mocked(listRecords).mockImplementation(async (k) => {
      if (k === "MOC-1") throw new Error("HTTP 503");
      return [];
    });
    const p = await getExplorer(NOW);
    expect(p.rows.map((r) => r.approval)).toEqual(["unknown", "not-approved"]);
    expect(p.warnings).toEqual(["The verdict history of 1 item could not be read, so their approval state shows as unknown."]);
  });

  it("a failed search is thrown for the resolver to show as an error", async () => {
    search.mockRejectedValue(new Error("GET /rest/api/3/search/jql → HTTP 400"));
    await expect(getExplorer(NOW)).rejects.toThrow("HTTP 400");
  });

  it("uses MARGIN_PROJECT_KEY like setup does, and refuses one that is not a project key", async () => {
    process.env["MARGIN_PROJECT_KEY"] = "PLANT";
    expect(await mocProjectKey()).toBe("PLANT");
    process.env["MARGIN_PROJECT_KEY"] = 'MOC" OR project = "HR';
    await expect(mocProjectKey()).rejects.toThrow("not a Jira project key");
  });

  it("refuses to write anything but a project key into the JQL, before any search", async () => {
    search.mockReset();
    await expect(projectItems('MOC" OR project = "HR')).rejects.toThrow("not a Jira project key");
    expect(search).not.toHaveBeenCalled();
  });
});
