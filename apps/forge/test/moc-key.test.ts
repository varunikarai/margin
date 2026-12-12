import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every read and write the three tools could make is mocked, so a refusal can be shown to make none of them.
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
// The searchable copy of the verdict (issue property `margin`) has its own tests in search-property.test.ts.
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));
vi.mock("../backend/package.ts", () => ({ writePackage: vi.fn() }));
const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@forge/kvs", () => ({ kvs: { get: vi.fn(async (k: string) => store.get(k)), set: vi.fn(async (k: string, v: unknown) => void store.set(k, v)) } }));

import { checkChange, draftMocPackage, explainVerdict } from "../backend/action.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { writePackage } from "../backend/package.ts";
import { mocProjectKey, notMocKey, saveProjectKey } from "../backend/project.ts";
import { saveRecord } from "../backend/store.ts";

const read = vi.mocked(readChangeProperty);
const save = vi.mocked(saveRecord);
const write = vi.mocked(writePackage);

beforeEach(() => {
  read.mockReset();
  save.mockReset();
  write.mockReset();
  save.mockResolvedValue(undefined);
  read.mockResolvedValue(DEMO_CHANGES.find((d) => d.slot === "change-1")!.change);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env["MARGIN_PROJECT_KEY"];
  store.clear();
});

function nothingTouched() {
  expect(read).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
}

describe("notMocKey", () => {
  it("accepts a key in the MOC project", async () => {
    expect(await notMocKey("MOC-3")).toBeNull();
    expect(await notMocKey("MOC-1234")).toBeNull();
  });

  it("refuses another project, a one-letter slip, a lower-case key and a bare issue id", async () => {
    for (const key of ["HR-5", "MOX-1", "MO-1", "MOCC-1", "moc-3", "10023"]) {
      expect(await notMocKey(key)).toBe(`${key} is not a MOC work item. Margin's tools take MOC keys only, for example MOC-3.`);
    }
  });

  it("follows MARGIN_PROJECT_KEY", async () => {
    process.env["MARGIN_PROJECT_KEY"] = "PLANT";
    expect(await notMocKey("PLANT-7")).toBeNull();
    expect(await notMocKey("MOC-3")).toContain("PLANT keys only");
  });

  it("follows the key setup recorded when MOC belonged to another project", async () => {
    await saveProjectKey("PMOC");
    expect(await notMocKey("PMOC-4")).toBeNull();
    expect(await notMocKey("MOC-3")).toBe("MOC-3 is not a PMOC work item. Margin's tools take PMOC keys only, for example PMOC-3.");
  });

  it("MARGIN_PROJECT_KEY wins over the recorded key", async () => {
    await saveProjectKey("PMOC");
    process.env["MARGIN_PROJECT_KEY"] = "PLANT";
    expect(await mocProjectKey()).toBe("PLANT");
  });

  it("an unreadable store falls back to MOC", async () => {
    const { kvs } = await import("@forge/kvs");
    vi.mocked(kvs.get).mockRejectedValueOnce(new Error("storage down"));
    expect(await mocProjectKey()).toBe("MOC");
  });
});

describe("the three agent tools refuse a key outside the MOC project before any read or write", () => {
  it("check_change by key", async () => {
    expect(await checkChange({ issueKey: "MOX-1" })).toEqual({
      verdict: "ERROR",
      error: "MOX-1 is not a MOC work item. Margin's tools take MOC keys only, for example MOC-3.",
      allowedOnApproval: false,
    });
    expect(await checkChange({ issueKey: " HR-5 " })).toMatchObject({ verdict: "ERROR", error: expect.stringContaining("HR-5 is not a MOC work item") });
    nothingTouched();
  });

  it("explain_verdict", async () => {
    expect(await explainVerdict({ issueKey: "MOX-1" })).toEqual({
      verdict: "ERROR",
      error: "MOX-1 is not a MOC work item. Margin's tools take MOC keys only, for example MOC-3.",
      allowedOnApproval: false,
    });
    nothingTouched();
  });

  it("draft_moc_package writes no page and no link", async () => {
    expect(await draftMocPackage({ issueKey: "HR-5" })).toEqual({
      outcome: "ERROR",
      error: "HR-5 is not a MOC work item. Margin's tools take MOC keys only, for example MOC-3.",
    });
    expect(await draftMocPackage({ issueKey: "MOX-13" })).toMatchObject({ outcome: "ERROR" });
    nothingTouched();
  });

  it("still checks, explains and drafts a MOC key", async () => {
    expect(await checkChange({ issueKey: "MOC-3" })).toMatchObject({ verdict: "BLOCK" });
    expect(await explainVerdict({ issueKey: "MOC-3" })).toMatchObject({ verdict: "BLOCK" });
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(2);
    write.mockRejectedValue(new Error("stop after the call"));
    await draftMocPackage({ issueKey: "MOC-3" });
    expect(write).toHaveBeenCalledWith("MOC-3", expect.anything());
  });

  it("returns an error, not a throw, when MARGIN_PROJECT_KEY is not a project key", async () => {
    process.env["MARGIN_PROJECT_KEY"] = "moc";
    expect(await checkChange({ issueKey: "MOC-3" })).toMatchObject({ verdict: "ERROR", error: expect.stringContaining("MARGIN_PROJECT_KEY") });
    expect(await draftMocPackage({ issueKey: "MOC-3" })).toMatchObject({ outcome: "ERROR", error: expect.stringContaining("MARGIN_PROJECT_KEY") });
    nothingTouched();
  });
});
