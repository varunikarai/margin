import { beforeEach, describe, expect, it, vi } from "vitest";

// The Jira calls are the only I/O; everything else runs for real (engine included).
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));

import { readChangeProperty } from "../backend/jira.ts";
import { run as validate } from "../backend/validator.ts";
import { changeFromInputs, checkChange } from "../backend/action.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";

const read = vi.mocked(readChangeProperty);
const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = (key: string) => ({ issue: { key }, transition: { from: { id: "10032" }, to: { id: "10002" } } });

beforeEach(() => {
  read.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("workflow validator", () => {
  it("refuses change #1 with the engine's message", async () => {
    read.mockResolvedValue(change("change-1"));
    const r = await validate(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: BLOCK\. P-101: C2 10\.80 barg ≥ E-101 design pressure 10\.00 barg\./);
    expect(r.errorMessage).toContain("10.7968 barg");
    expect(read).toHaveBeenCalledWith("MOC-3", "app");
  });

  it("allows change #2", async () => {
    read.mockResolvedValue(change("change-2"));
    expect(await validate(event("MOC-4"))).toEqual({ result: true });
  });

  it("refuses a work item with no change recorded", async () => {
    read.mockResolvedValue(undefined);
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("Margin: NEEDS_DATA");
    expect(r.errorMessage).toContain("no proposed change recorded");
  });

  it("refuses malformed change data instead of guessing", async () => {
    read.mockResolvedValue({ assetTag: "P-101", newSpec: { impellerDiameter: { value: "260", unit: "mm" } } });
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("finite number");
  });

  it("refuses a physically impossible change (engine input error)", async () => {
    read.mockResolvedValue({ assetTag: "P-101", newSpec: { impellerDiameter: { value: 300, unit: "mm" } } });
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("casing maximum");
  });

  it("fails closed when Jira cannot be read", async () => {
    read.mockRejectedValue(new Error("could not read MOC-3 (HTTP 503)"));
    const r = await validate(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not run for MOC-3");
    expect(r.errorMessage).toContain("HTTP 503");
  });

  it("fails closed on an event without a work item", async () => {
    const r = await validate({} as never);
    expect(r.result).toBe(false);
  });
});

describe("check_change action / MCP tool", () => {
  it("maps inputs to a newSpec with units, numeric strings included", () => {
    expect(changeFromInputs({ assetTag: "P-101", impellerDiameterMm: "260" as never, shutoffHeadM: 120 })).toEqual({
      assetTag: "P-101",
      type: "permanent",
      newSpec: {
        impellerDiameter: { value: 260, unit: "mm", source: "USER" },
        shutoffHead: { value: 120, unit: "m", source: "VENDOR" },
      },
    });
  });

  it("returns BLOCK for P-101 and PASS-side for P-102 from direct inputs", async () => {
    const block = await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 });
    expect(block).toMatchObject({ verdict: "BLOCK", allowedOnApproval: false });
    const ok = await checkChange({ assetTag: "P-102", impellerDiameterMm: 260 });
    expect(ok).toMatchObject({ verdict: "NEEDS_MOC", allowedOnApproval: true });
    expect(read).not.toHaveBeenCalled();
  });

  it("returns the arithmetic word for word", async () => {
    const out = (await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 })) as { checks: { check: string; arithmetic: string[] }[] };
    const c2 = out.checks.find((c) => c.check === "C2")!;
    expect(c2.arithmetic).toContain("p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg");
  });

  it("checks the change recorded on a work item, as the user", async () => {
    read.mockResolvedValue(change("change-1"));
    const out = await checkChange({ issueKey: " MOC-3 " });
    expect(out).toMatchObject({ verdict: "BLOCK" });
    expect(read).toHaveBeenCalledWith("MOC-3", "user");
  });

  it("answers NEEDS_DATA when no values are given", async () => {
    expect(await checkChange({ assetTag: "P-101" })).toMatchObject({ verdict: "NEEDS_DATA", allowedOnApproval: false });
  });

  it("reports an error, never a verdict, when Jira fails", async () => {
    read.mockRejectedValue(new Error("HTTP 500"));
    expect(await checkChange({ issueKey: "MOC-3" })).toEqual({ verdict: "ERROR", error: "HTTP 500", allowedOnApproval: false });
  });
});
