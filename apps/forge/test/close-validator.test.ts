import { beforeEach, describe, expect, it, vi } from "vitest";

// Jira, the plant register and the history store are the only I/O; the engine and its clock run for real.
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn(), listRecords: vi.fn() }));
vi.mock("../backend/plantSource.ts", () => ({ getPlant: vi.fn() }));

import type { Equipment } from "@margin/engine";
import { run as validateClose } from "../backend/closeValidator.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { type VerdictRecord, buildRecord } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { getPlant } from "../backend/plantSource.ts";
import { listRecords, saveRecord } from "../backend/store.ts";

const read = vi.mocked(readChangeProperty);
const save = vi.mocked(saveRecord);
const list = vi.mocked(listRecords);
const plantNow = vi.mocked(getPlant);
const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = (key: string) => ({ issue: { key }, transition: { from: { id: "10105" }, to: { id: "10106" } }, atlassianId: "acc-7" });
const plant = loadPlant();

/** The record the Approve validator stores when it lets a change through, against `against` plant data. */
function approved(key: string, raw: unknown, against: Equipment[] = plant): VerdictRecord {
  const assessment = checkRaw(key, raw, against, new Date("2026-12-03T11:00:00Z"));
  return buildRecord({ issueKey: key, raw, plant: against, assessment, surface: "validator", actor: { accountId: "acc-ravi" } });
}

/** A register import that sets one item's design pressure. */
function withDesignPressure(tag: string, barg: number): Equipment[] {
  return plant.map((e) => (e.tag === tag ? { ...e, design: { ...e.design, designPressure: { value: barg, unit: "barg", source: "DATASHEET" as const } } } : e));
}

beforeEach(() => {
  read.mockReset();
  save.mockReset();
  save.mockResolvedValue(undefined);
  list.mockReset();
  list.mockResolvedValue([]);
  plantNow.mockReset();
  plantNow.mockResolvedValue(plant);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("close validator", () => {
  it("refuses to close the demo bypass, approved until 2026-12-01, and names the two decisions", async () => {
    read.mockResolvedValue(change("change-5"));
    const r = await validateClose(event("MOC-7"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: C4 BLOCK\. E-101: expiry 2026-12-01T09:59:59\.999Z \(end of 2026-12-01 at UTC\+14:00/m);
    expect(r.errorMessage).toContain("Close: temporary change removed");
    expect(r.errorMessage).toContain("Extend: new review");
  });

  it("lets a temporary change inside its period close", async () => {
    read.mockResolvedValue({ ...change("change-5"), expiry: "2099-01-01" });
    expect(await validateClose(event("MOC-7"))).toEqual({ result: true });
  });
  it("lets a temporary change inside its period close", async () => {
    read.mockResolvedValue({ ...change("change-5"), expiry: "2099-01-01" });
    expect(await validateClose(event("MOC-7"))).toEqual({ result: true });
  });

  it("marks the change closed in the ledger when Close passes, and does not hold the close up if that write fails", async () => {
    const { markClosed } = await import("../backend/ledger.ts");
    vi.mocked(markClosed).mockClear();
    read.mockResolvedValue({ ...change("change-5"), expiry: "2099-01-01" });
    expect(await validateClose(event("MOC-7"))).toEqual({ result: true });
    expect(markClosed).toHaveBeenCalledTimes(1);
    vi.mocked(markClosed).mockRejectedValueOnce(new Error("HTTP 503"));

    read.mockResolvedValue({ ...change("change-5"), expiry: "2099-01-01" });
    expect(await validateClose(event("MOC-7"))).toEqual({ result: true });
  });

  it("lets an allowed permanent change with no approval on record close, and refuses a refused one (fail closed)", async () => {
    read.mockResolvedValue(change("change-2")); // P-102 260 mm: NEEDS_MOC
    expect(await validateClose(event("MOC-4"))).toEqual({ result: true });
    read.mockResolvedValue(change("change-1")); // P-101 260 mm: BLOCK on C2
    const r = await validateClose(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: no approval of MOC-3 is in the verdict history Close reads, and checked now it is BLOCK/);
  });

  it("stores the run in the history as a close check, with who closed it", async () => {
    read.mockResolvedValue(change("change-5"));
    await validateClose(event("MOC-7"));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toMatchObject({
      issueKey: "MOC-7",
      surface: "close-validator",
      actor: { accountId: "acc-7" },
      transition: { from: "10105", to: "10106" },
    });
  });

  it("refuses a close it cannot record", async () => {
    read.mockResolvedValue(change("change-2"));
    save.mockRejectedValue(new Error("store down"));
    const r = await validateClose(event("MOC-4"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not be stored");
  });

  it("refuses when Jira cannot be read (fail closed)", async () => {
    read.mockRejectedValue(new Error("HTTP 503"));
    const r = await validateClose(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not run for MOC-3");
  });
});

describe("close validator: an approval the plant data or the change has moved away from", () => {
  const p102 = change("change-2"); // P-102 260 mm impeller, feeds E-102 (design 16 barg): C2 10.80 barg, NEEDS_MOC

  it("refuses P-102 approved against E-102 at 16 barg after an import sets E-102 to 10 barg, and sends it back through Approve", async () => {
    const rec = approved("MOC-2", p102);
    expect(rec).toMatchObject({ status: "NEEDS_MOC", allowed: true });
    read.mockResolvedValue(p102);
    list.mockResolvedValue([rec]);
    plantNow.mockResolvedValue(withDesignPressure("E-102", 10));
    const r = await validateClose(event("MOC-2"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: .* was approved 2026-12-03 11:00 UTC as NEEDS_MOC, but since then the plant data has changed\./);
    expect(r.errorMessage).toContain("Checked now, it is BLOCK: P-102: C2 10.80 barg");
    expect(r.errorMessage).toContain("It must go back through Approve");
    expect(r.errorMessage).toContain('"Extend: new review"');
    expect(r.errorMessage).not.toContain("edited");
    // The refused close is on record like every other run.
    expect(save.mock.calls[0]![0]).toMatchObject({ issueKey: "MOC-2", surface: "close-validator", status: "BLOCK", allowed: false });
  });

  it("lets an approved change close when the plant data has not changed", async () => {
    read.mockResolvedValue(p102);
    list.mockResolvedValue([approved("MOC-2", p102)]);
    expect(await validateClose(event("MOC-2"))).toEqual({ result: true });
  });

  it("lets an approved change close when the plant data changed but the change is still allowed", async () => {
    read.mockResolvedValue(p102);
    list.mockResolvedValue([approved("MOC-2", p102)]);
    // E-102 re-rated to 12 barg: C2 10.80 barg still below it.
    plantNow.mockResolvedValue(withDesignPressure("E-102", 12));
    expect(await validateClose(event("MOC-2"))).toEqual({ result: true });
  });

  it("refuses a change edited after approval that would now be refused, and says the change itself was edited", async () => {
    read.mockResolvedValue(change("change-1")); // P-101 260 mm: BLOCK on C2
    list.mockResolvedValue([approved("MOC-3", change("change-3"))]); // approved as the 240 mm like-for-like
    const r = await validateClose(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("since then the change itself was edited.");
    expect(r.errorMessage).not.toContain("plant data has changed");
    expect(r.errorMessage).toContain("It must go back through Approve");
  });

  it("still refuses an expired temporary change on C4, with C4's decisions, when the plant data changed too", async () => {
    const bypass = change("change-5");
    read.mockResolvedValue(bypass);
    list.mockResolvedValue([approved("MOC-7", bypass)]);
    plantNow.mockResolvedValue(withDesignPressure("E-102", 12));
    const r = await validateClose(event("MOC-7"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: C4 BLOCK\. E-101: expiry 2026-12-01T09:59:59\.999Z \(end of 2026-12-01 at UTC\+14:00/m);
    expect(r.errorMessage).toContain("Close: temporary change removed");
  });

  it("refuses when the history cannot be read (fail closed)", async () => {
    read.mockResolvedValue(p102);
    list.mockRejectedValue(new Error("KVS down"));
    const r = await validateClose(event("MOC-2"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not run for MOC-2");
  });
});
