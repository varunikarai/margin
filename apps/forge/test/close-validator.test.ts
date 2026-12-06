import { beforeEach, describe, expect, it, vi } from "vitest";

// Jira and the history store are the only I/O; the engine and its clock run for real.
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));

import { run as validateClose } from "../backend/closeValidator.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { saveRecord } from "../backend/store.ts";

const read = vi.mocked(readChangeProperty);
const save = vi.mocked(saveRecord);
const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = (key: string) => ({ issue: { key }, transition: { from: { id: "10105" }, to: { id: "10106" } }, atlassianId: "acc-7" });

beforeEach(() => {
  read.mockReset();
  save.mockReset();
  save.mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("close validator", () => {
  it("refuses to close the demo bypass, approved until 2026-12-01, and names the two decisions", async () => {
    read.mockResolvedValue(change("change-5"));
    const r = await validateClose(event("MOC-7"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: C4 BLOCK\. E-101: expiry 2026-12-01T09:59:59\.999Z \(end of 2026-12-01 at UTC\+14:00/);
    expect(r.errorMessage).toContain("Close: temporary change removed");
    expect(r.errorMessage).toContain("Extend: new review");
  });

  it("lets a temporary change inside its period close", async () => {
    read.mockResolvedValue({ ...change("change-5"), expiry: "2099-01-01" });
    expect(await validateClose(event("MOC-7"))).toEqual({ result: true });
  });

  it("lets a permanent change close: its limits were checked on Approve", async () => {
    read.mockResolvedValue(change("change-1"));
    expect(await validateClose(event("MOC-3"))).toEqual({ result: true });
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
    read.mockResolvedValue(change("change-1"));
    save.mockRejectedValue(new Error("store down"));
    const r = await validateClose(event("MOC-3"));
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
