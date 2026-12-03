import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type Change,
  type Equipment,
  C4,
  C5,
  DEFAULT_CONFIG,
  EngineInputError,
  coversBlockedOutlet,
  evaluate,
  parseExpiry,
} from "../src/index.ts";

const plantFile = fileURLToPath(new URL("../../../demo-plant/plant.json", import.meta.url));
const plant = (JSON.parse(readFileSync(plantFile, "utf8")) as { items: Equipment[] }).items;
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
  it("reads a time with no offset as UTC, not the server's time zone", () => {
    expect(parseExpiry("2026-12-10T10:00").toISOString()).toBe("2026-12-10T10:00:00.000Z");
    expect(parseExpiry("2026-12-10 10:00:30").toISOString()).toBe("2026-12-10T10:00:30.000Z");
  });
  it.each(["soon", "2026-13-01", "2026-02-30", "", "2026-02-30T10:00Z", "2026-12-10T25:00"])("rejects %j", (s) => {
    expect(() => parseExpiry(s)).toThrow(EngineInputError);
  });
  // JavaScript's Date parser accepts these; read US-style, "12/10/2026" meant
  // as 12 October would pass on 5 December while 54 days overdue.
  it.each(["12/10/2026", "10/12/2026", "Dec 10 2026", "2026/12/10", "20261210"])("rejects the non-ISO date %j", (s) => {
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

describe("C5", () => {
  it("matches only 'blocked outlet: <this pump>'", () => {
    expect(coversBlockedOutlet(["blocked outlet: P-101"], "P-101")).toBe(true);
    expect(coversBlockedOutlet(["BLOCKED OUTLET:P-101 "], "P-101")).toBe(true);
    expect(coversBlockedOutlet(["blocked outlet"], "P-101")).toBe(false);
    expect(coversBlockedOutlet(["blocked outlet: P-102"], "P-101")).toBe(false);
  });
  it("applies exactly when C2 does", () => {
    expect(C5.appliesTo(swap("P-101"), plant)).toBe(true);
    expect(C5.appliesTo(swap("E-101"), plant)).toBe(false);
  });
  it("is NEEDS_DATA when C2 has no shutoff pressure", () => {
    const thin: Equipment[] = [{ tag: "P-9", kind: "pump", design: {}, downstream: ["E-101"] }, ...plant];
    expect(C5.run(swap("P-9"), thin, DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
  });
  it("is NEEDS_DATA when a downstream item has no design pressure", () => {
    const p = plant.map((e) => (e.tag === "E-102" ? { ...e, design: {} } : e));
    expect(C5.run(swap("P-102"), p, DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
  });
  it("carries a numeric limit only for a capacity or set-pressure BLOCK", () => {
    const r = C5.run(swap("P-101"), plant, DEFAULT_CONFIG);
    expect(r.status).toBe("BLOCK");
    expect(r.limitHit).toBeUndefined();
  });
  it("prefers a new flow in the change over the design record", () => {
    const p = plant.map((e) => {
      if (e.tag === "E-101") return { ...e, reliefBasis: { psvTag: "PSV-101", scenariosCovered: ["blocked outlet: P-101"] } };
      if (e.tag === "PSV-101") return { ...e, design: { ...e.design, ratedCapacity: { value: 30, unit: "m3/h", source: "DATASHEET" as const } } };
      if (e.tag === "P-101") return { ...e, design: { ...e.design, flowAtRelievingPressure: { value: 22, unit: "m3/h", source: "VENDOR" as const } } };
      return e;
    });
    const c = swap("P-101");
    c.newSpec["flowAtRelievingPressure"] = { value: 31, unit: "m3/h", source: "VENDOR" };
    const r = C5.run(c, p, DEFAULT_CONFIG);
    expect(r.status).toBe("BLOCK");
    expect(r.limitHit).toMatchObject({ name: "PSV-101 rated capacity", limit: { value: 30, unit: "m3/h" } });
    // Without the new flow, the design-record value is used and flagged.
    const r2 = C5.run(swap("P-101"), p, DEFAULT_CONFIG);
    expect(r2.status).toBe("PASS");
    expect(r2.notes.join(" ")).toContain("design-record value");
  });
});

describe("evaluate() on the demo plant with C4 and C5 registered", () => {
  it("P-101 swap: C1 NEEDS_MOC, C2 BLOCK, C5 BLOCK", () => {
    const v = evaluate(swap("P-101"), plant);
    expect(v.results.map((r) => [r.checkId, r.status])).toEqual([
      ["C1", "NEEDS_MOC"],
      ["C2", "BLOCK"],
      ["C5", "BLOCK"],
    ]);
    expect(v.status).toBe("BLOCK");
  });
  it("P-102 swap: C2 and C5 pass, overall NEEDS_MOC", () => {
    const v = evaluate(swap("P-102"), plant);
    expect(v.results.map((r) => [r.checkId, r.status])).toEqual([
      ["C1", "NEEDS_MOC"],
      ["C2", "PASS"],
      ["C5", "PASS"],
    ]);
    expect(v.status).toBe("NEEDS_MOC");
  });
});
