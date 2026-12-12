import { beforeEach, describe, expect, it, vi } from "vitest";

// Jira (issues and app properties) is the in-memory site the red team uses; the register time is set per test.
vi.mock("@forge/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@forge/api")>();
  const { fakeApi } = await import("../redteam/world.ts");
  return { ...real, default: fakeApi };
});
const register = vi.hoisted(() => ({ state: undefined as undefined | { status: "ready"; at: string; how: "import" } }));
vi.mock("../backend/plantSource.ts", () => ({ registerState: async () => register.state }));

import { type LedgerEntry, PENDING_TTL_MS, counts, countedFromLedger, isPermanent, mergeCounted } from "../backend/core/ledger.ts";
import { LEDGER, clearPending, ledgerChanges, ledgerEntries, markApproved, markClosed, markPending } from "../backend/ledger.ts";
import { putIssue, resetWorld, setStatus, world } from "../redteam/world.ts";

const NOW = new Date("2026-12-12T10:00:00Z");
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  issueKey: "MOC-4",
  state: "approved",
  at: "2026-12-12T09:00:00Z",
  change: { assetTag: "P-101", type: "permanent", newSpec: {} },
  permanent: true,
  ...over,
});
const ctx = (over: Partial<Parameters<typeof counts>[1]> = {}) => ({ exceptKey: "MOC-8", now: NOW, gone: new Set<string>(), ...over });

describe("which ledger entries count (core/ledger.ts)", () => {
  it("counts an approved change, never the change being checked", () => {
    expect(counts(entry(), ctx())).toBe(true);
    expect(counts(entry(), ctx({ exceptKey: "MOC-4" }))).toBe(false);
  });

  it("counts a pending entry only while its gate run could still be going", () => {
    const fresh = entry({ state: "pending", at: new Date(NOW.getTime() - 1000).toISOString() });
    const stale = entry({ state: "pending", at: new Date(NOW.getTime() - PENDING_TTL_MS - 1).toISOString() });
    expect(counts(fresh, ctx())).toBe(true);
    expect(counts(stale, ctx())).toBe(false);
  });

  it("counts a closed permanent change until the register is imported after it, and never a closed temporary one", () => {
    const closed = entry({ state: "closed", closedAt: "2026-12-12T09:30:00Z" });
    expect(counts(closed, ctx())).toBe(true);
    expect(counts(closed, ctx({ registerAt: "2026-12-12T09:00:00Z" }))).toBe(true);
    expect(counts(closed, ctx({ registerAt: "2026-12-12T09:45:00Z" }))).toBe(false);
    expect(counts(entry({ state: "closed", permanent: false, closedAt: "2026-12-12T09:30:00Z" }), ctx())).toBe(false);
  });

  it("drops a rejected or deleted work item, and an entry with no change", () => {
    expect(counts(entry(), ctx({ gone: new Set(["MOC-4"]) }))).toBe(false);
    expect(counts(entry({ change: null }), ctx())).toBe(false);
  });

  it("reads a change as permanent unless it says temporary", () => {
    expect(isPermanent({ type: "temporary" })).toBe(false);
    expect(isPermanent({ type: "permanent" })).toBe(true);
    expect(isPermanent({})).toBe(true);
    expect(isPermanent(null)).toBe(true);
  });

  it("keeps one change per work item, the ledger's copy first", () => {
    const merged = mergeCounted([{ id: "MOC-4", change: "approved copy" }], [{ id: "MOC-4", change: "edited since" }, { id: "MOC-5", change: "older" }]);
    expect(merged).toEqual([{ id: "MOC-4", change: "approved copy" }, { id: "MOC-5", change: "older" }]);
    expect(countedFromLedger([entry(), entry({ issueKey: "MOC-8" })], ctx())).toEqual([{ id: "MOC-4", change: entry().change }]);
  });
});

describe("the ledger's reads and writes (backend/ledger.ts)", () => {
  const TEMP = { assetTag: "P-101", type: "temporary", expiry: "2099-01-01", newSpec: {} };
  const PERM = { assetTag: "P-101", type: "permanent", newSpec: {} };

  beforeEach(() => {
    resetWorld();
    register.state = undefined;
  });

  it("goes pending, then approved; a refusal clears only a pending entry", async () => {
    putIssue("MOC-4", PERM);
    await markPending("MOC-4", PERM, NOW);
    expect((await ledgerEntries("MOC"))[0]).toMatchObject({ state: "pending", permanent: true });
    await clearPending("MOC-4");
    expect(await ledgerEntries("MOC")).toEqual([]);
    await markApproved("MOC-4", PERM, "rec-1", NOW);
    await clearPending("MOC-4");
    expect((await ledgerEntries("MOC"))[0]).toMatchObject({ state: "approved", recordId: "rec-1" });
  });

  it("keeps an approved entry approved while the same change is checked again (an extension)", async () => {
    await markApproved("MOC-4", TEMP, "rec-1", NOW);
    await markPending("MOC-4", { ...TEMP, expiry: "2099-06-01" }, NOW);
    expect((await ledgerEntries("MOC"))[0]).toMatchObject({ state: "approved", change: TEMP });
  });

  it("removes a temporary change at Close and keeps a permanent one as closed", async () => {
    await markApproved("MOC-4", TEMP, "rec-1", NOW);
    await markApproved("MOC-5", PERM, "rec-2", NOW);
    await markClosed("MOC-4", NOW);
    await markClosed("MOC-5", NOW);
    expect(world.appProps.has(`${LEDGER}MOC-4`)).toBe(false);
    expect(await ledgerEntries("MOC")).toEqual([expect.objectContaining({ issueKey: "MOC-5", state: "closed", closedAt: NOW.toISOString() })]);
  });

  it("stops counting a rejected or deleted work item, by status name without case", async () => {
    putIssue("MOC-4", PERM);
    putIssue("MOC-5", PERM);
    await markApproved("MOC-4", PERM, "rec-1", NOW);
    await markApproved("MOC-5", PERM, "rec-2", NOW);
    await markApproved("MOC-6", PERM, "rec-3", NOW); // no such work item any more
    setStatus("MOC-5", "REJECTED");
    expect((await ledgerChanges("MOC-8", NOW)).map((c) => c.id)).toEqual(["MOC-4"]);
    setStatus("MOC-4", "Draft"); // returned to draft: its hardware may be in, so it still counts
    expect((await ledgerChanges("MOC-8", NOW)).map((c) => c.id)).toEqual(["MOC-4"]);
  });

  it("drops a closed permanent change once the register is imported after its close", async () => {
    putIssue("MOC-4", PERM);
    await markApproved("MOC-4", PERM, "rec-1", NOW);
    await markClosed("MOC-4", NOW);
    expect((await ledgerChanges("MOC-8", NOW)).map((c) => c.id)).toEqual(["MOC-4"]);
    register.state = { status: "ready", at: new Date(NOW.getTime() + 60_000).toISOString(), how: "import" };
    expect(await ledgerChanges("MOC-8", NOW)).toEqual([]);
  });

  it("throws when Jira cannot answer, so the gate refuses", async () => {
    putIssue("MOC-4", PERM);
    await markApproved("MOC-4", PERM, "rec-1", NOW);
    world.outage = 503;
    await expect(ledgerChanges("MOC-8", NOW)).rejects.toThrow(/503/);
  });
});
