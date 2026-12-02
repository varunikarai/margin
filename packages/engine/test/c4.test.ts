import { describe, expect, it } from "vitest";
import {
  type Change,
  type Equipment,
  C4,
  DEFAULT_CONFIG,
  EngineInputError,
  evaluate,
  parseExpiry,
} from "../src/index.ts";

const plant: Equipment[] = [{ tag: "P-101", kind: "pump", design: {} }];
const swap = (tag: string, mm = 260): Change => ({
  id: "X",
  assetTag: tag,
  type: "permanent",
  oldSpec: {},
  newSpec: { impellerDiameter: { value: mm, unit: "mm" } },
});
const temp = (expiry?: string): Change => ({
  id: "T",
  assetTag: "V-201",
  type: "temporary",
  oldSpec: {},
  newSpec: { bypass: "installed" },
  ...(expiry !== undefined ? { expiry } : {}),
});

describe("parseExpiry", () => {
  it("reads a date as the end of that day, UTC", () => {
    expect(parseExpiry("2026-12-10").toISOString()).toBe("2026-12-10T23:59:59.999Z");
  });
  it("keeps a full timestamp", () => {
    expect(parseExpiry("2026-12-10T08:00:00+05:30").toISOString()).toBe("2026-12-10T02:30:00.000Z");
  });
  it.each(["soon", "2026-13-01", "2026-02-30", ""])("rejects %j", (s) => {
    expect(() => parseExpiry(s)).toThrow(EngineInputError);
  });
});

describe("C4", () => {
  it("does not apply to a permanent change", () => {
    expect(C4.appliesTo(swap("P-101"), plant)).toBe(false);
  });
  it("is NEEDS_DATA without an evaluation time when called directly", () => {
    expect(C4.run(temp("2026-12-31"), [], DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
  });
  it("runs inside evaluate() on the shared clock", () => {
    const v = evaluate(temp("2026-12-01"), [{ tag: "V-201", kind: "vessel", design: {} }], DEFAULT_CONFIG, undefined, new Date("2026-12-05T00:00:00Z"));
    const c4 = v.results.find((r) => r.checkId === "C4")!;
    expect(c4.status).toBe("BLOCK");
    expect(v.status).toBe("BLOCK");
  });
  it("throws on an invalid expiry instead of guessing", () => {
    expect(() => C4.run(temp("next week"), [], { ...DEFAULT_CONFIG, now: "2026-12-05T00:00:00Z" })).toThrow(EngineInputError);
  });
  it("the warning window is inclusive of exactly 7 days", () => {
    const at = (now: string) => C4.run(temp("2026-12-10T00:00:00Z"), [], { ...DEFAULT_CONFIG, now });
    expect(at("2026-12-03T00:00:00Z").notes).toHaveLength(1);
    expect(at("2026-12-02T23:59:59.999Z").notes).toHaveLength(0);
  });
});

