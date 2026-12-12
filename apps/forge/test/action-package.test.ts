import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../backend/package.ts", () => ({ writePackage: vi.fn() }));
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));

import { draftMocPackage, siteOf } from "../backend/action.ts";
import { type PackageResult, writePackage } from "../backend/package.ts";

const write = vi.mocked(writePackage);
const result: PackageResult = {
  issueKey: "MOC-13",
  title: "MOC package · MOC-13",
  url: "https://x.atlassian.net/wiki/spaces/PLANT/pages/9",
  pageId: "9",
  outcome: "updated",
  version: 3,
  at: "2026-12-04T08:00:00.000Z",
  wroteAs: "user",
  verdict: "BLOCK",
  allowedOnApproval: false,
  recordId: "MOC-13:r",
  warnings: [],
};

beforeEach(() => {
  write.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("draft_moc_package", () => {
  it("writes the package for the key, as the caller, on the caller's site", async () => {
    write.mockResolvedValue(result);
    const out = await draftMocPackage({ issueKey: " MOC-13 " }, { principal: { accountId: "acc-9" }, installContext: "ari:cloud:jira::site/cloud-7" });
    expect(write).toHaveBeenCalledWith("MOC-13", { who: { accountId: "acc-9" }, cloudId: "cloud-7" });
    expect(out).toMatchObject({
      outcome: "updated",
      page: { title: "MOC package · MOC-13", url: result.url, version: 3 },
      verdict: "BLOCK",
      allowedOnApproval: false,
      verdictRecord: "MOC-13:r",
      writtenAs: "the requesting user",
    });
    expect((out as { instructions: string }).instructions).toContain("exactly as returned");
  });

  it("says when the app wrote the page", async () => {
    write.mockResolvedValue({ ...result, wroteAs: "app" });
    expect(await draftMocPackage({ issueKey: "MOC-13" })).toMatchObject({ writtenAs: expect.stringContaining("Margin app") });
  });

  it("needs a key", async () => {
    expect(await draftMocPackage({})).toEqual({ outcome: "ERROR", error: "issueKey is required, for example MOC-13" });
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses values given beside the key, before anything is read or written", async () => {
    const out = await draftMocPackage({ issueKey: "MOC-4", impellerDiameterMm: 300 } as never);
    expect(out).toEqual({
      outcome: "ERROR",
      error: "impellerDiameterMm: given with issueKey MOC-4, so not used. draft_moc_package reads the change recorded on that work item. Call it with issueKey alone, or call check_change with assetTag and the new values (no issueKey) to check those.",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("returns an error instead of throwing", async () => {
    write.mockRejectedValue(new Error("could not read MOC-13 (HTTP 403)"));
    expect(await draftMocPackage({ issueKey: "MOC-13" })).toEqual({ outcome: "ERROR", error: "could not read MOC-13 (HTTP 403)" });
  });
});

describe("siteOf", () => {
  it("reads the site from the context, the payload or the install context", () => {
    expect(siteOf({}, { cloudId: "a" })).toBe("a");
    expect(siteOf({ context: { cloudId: "b" } })).toBe("b");
    expect(siteOf({}, { installContext: "ari:cloud:jira::site/c-1" })).toBe("c-1");
    expect(siteOf({ context: { installContext: "ari:cloud:confluence::site/d" } })).toBe("d");
    expect(siteOf({})).toBeUndefined();
  });
});
