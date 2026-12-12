/** Which approved changes the gate counts, and from where it reads them. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/project.ts", () => ({ projectItems: vi.fn(), inBatches: (xs: unknown[], f: (x: unknown) => unknown) => Promise.all(xs.map(f)) }));
vi.mock("../backend/store.ts", () => ({ listRecords: vi.fn() }));

import { approvedChanges } from "../backend/approved.ts";
import type { VerdictRecord } from "../backend/core/history.ts";
import { ledgerChanges } from "../backend/ledger.ts";
import { projectItems } from "../backend/project.ts";
import { listRecords } from "../backend/store.ts";

const change = (mm: number) => ({ assetTag: "P-101", newSpec: { impellerDiameter: { value: mm, unit: "mm" } } });
const item = (key: string, statusName: string, raw?: unknown) => ({ issue: { key, summary: "", statusName, statusCategory: "indeterminate" }, raw });
const approval = (approved: unknown, more = {}) => ({ at: "2026-12-01T00:00:00Z", surface: "validator", allowed: true, change: approved, plantHash: "", ...more }) as unknown as VerdictRecord;
const answer = (items: unknown[], truncated = false) => vi.mocked(projectItems).mockResolvedValue({ items, truncated } as never);

beforeEach(() => {
  vi.mocked(listRecords).mockReset().mockResolvedValue([]);
});

describe("approvedChanges", () => {
  it("reads every open item of the item's own project, as the app", async () => {
    answer([]);
    expect(await approvedChanges("SITE-A-12")).toEqual([]);
    expect(projectItems).toHaveBeenLastCalledWith("SITE-A", { as: "app", openOnly: true, max: 1000 });
  });

  it("puts the ledger's changes first and takes its copy of one found by status too", async () => {
    answer([item("MOC-4", "Approved", change(250)), item("MOC-5", "Approved", change(240))]);
    vi.mocked(ledgerChanges).mockResolvedValue([{ id: "MOC-4", change: change(260) }]);
    const both = [{ id: "MOC-4", change: change(260) }, { id: "MOC-5", change: change(240) }];
    expect(await approvedChanges("MOC-8")).toEqual(both);
    expect(await approvedChanges("MOC-8", true)).toEqual(both);
    expect(vi.mocked(listRecords).mock.calls.map(([key]) => key)).toEqual(["MOC-5"]); // the ledger's needs no history
    vi.mocked(ledgerChanges).mockResolvedValue([]);
  });

  it("throws when the list was cut short, so the gate refuses", async () => {
    answer([item("MOC-4", "Approved", change(260))], true);
    await expect(approvedChanges("MOC-8")).rejects.toThrow("more than 1000 open work items");
    await expect(approvedChanges("MOC-8", true)).rejects.toThrow("more than 1000 open work items");
  });

  it("for the gate, takes the change that was approved, not the one on the item now", async () => {
    answer([item("MOC-4", "Approved", change(240)), item("MOC-5", "Hazard review", change(250)), item("MOC-8", "Approved", change(255))]);
    vi.mocked(listRecords).mockResolvedValue([approval(change(260))]);
    expect(await approvedChanges("MOC-8", true)).toEqual([{ id: "MOC-4", change: change(260) }]);
    expect(vi.mocked(listRecords).mock.calls.map((c) => c[0])).toEqual(["MOC-4"]);
    // The panel shows what is on the item now, and reads no history for it.
    vi.mocked(listRecords).mockClear();
    expect(await approvedChanges("MOC-8")).toEqual([{ id: "MOC-4", change: change(240) }]);
    expect(listRecords).not.toHaveBeenCalled();
  });

  it("an item in force with no approval on record still counts, as it is now", async () => {
    answer([item("MOC-4", "Implemented (PSSR)", change(260)), item("MOC-5", "Approved")]);
    vi.mocked(listRecords).mockResolvedValue([approval(change(300), { allowed: false }), approval(change(310), { surface: "panel" })]);
    expect(await approvedChanges("MOC-8", true)).toEqual([{ id: "MOC-4", change: change(260) }]);
  });

  it("an approval on record counts even when the change was deleted from the item", async () => {
    answer([item("MOC-4", "Approved")]);
    vi.mocked(listRecords).mockResolvedValue([approval(change(260))]);
    expect(await approvedChanges("MOC-8", true)).toEqual([{ id: "MOC-4", change: change(260) }]);
  });

  it("throws when a history cannot be read", async () => {
    answer([item("MOC-4", "Approved", change(260))]);
    vi.mocked(listRecords).mockRejectedValue(new Error("HTTP 503"));
    await expect(approvedChanges("MOC-8", true)).rejects.toThrow("HTTP 503");
  });
});
