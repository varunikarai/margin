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
  it("reads a date as the end of that day in the site's UTC offset", () => {
    expect(parseExpiry("2026-12-10", "+00:00").toISOString()).toBe("2026-12-10T23:59:59.999Z");
    expect(parseExpiry("2026-12-10", "+05:30").toISOString()).toBe("2026-12-10T18:29:59.999Z");
    expect(parseExpiry("2026-12-10", "-05:00").toISOString()).toBe("2026-12-11T04:59:59.999Z");
  });
  it("with no site offset, ends a date at the earliest moment it ends anywhere (UTC+14:00)", () => {
    expect(parseExpiry("2026-12-10").toISOString()).toBe("2026-12-10T09:59:59.999Z");
  });
  it("keeps a full timestamp", () => {
    expect(parseExpiry("2026-12-10T08:00:00+05:30").toISOString()).toBe("2026-12-10T02:30:00.000Z");
  });
  it("reads a time with no offset in the site's offset, never the server's time zone", () => {
    expect(parseExpiry("2026-12-10T10:00", "+00:00").toISOString()).toBe("2026-12-10T10:00:00.000Z");
    expect(parseExpiry("2026-12-10 10:00:30", "+00:00").toISOString()).toBe("2026-12-10T10:00:30.000Z");
    expect(parseExpiry("2026-12-10T10:00", "+05:30").toISOString()).toBe("2026-12-10T04:30:00.000Z");
    // No site offset: the earliest instant that wall-clock time occurs (UTC+14:00).
    expect(parseExpiry("2026-12-10T10:00").toISOString()).toBe("2026-12-09T20:00:00.000Z");
  });
  it("an offset written in the expiry wins over the site offset", () => {
    expect(parseExpiry("2026-12-10T08:00:00+05:30", "-05:00").toISOString()).toBe("2026-12-10T02:30:00.000Z");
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
  // Review finding F4: the drawer said "4 days overdue" in the line and "daysLeft -3 d" in the results.
  it("reports the same whole-day count in its output as in its wording (F4)", () => {
    const at = (expiry: string, now: string) => C4.run(temp(expiry), [], { ...DEFAULT_CONFIG, now });
    const overdue = at("2026-12-01", "2026-12-05T00:00:00.000Z");
    expect(overdue.arithmetic.join(" ")).toContain("4 days overdue");
    expect(overdue.outputs).toEqual({ daysOverdue: { value: 4, unit: "d" } });
    const left = at("2026-12-10", "2026-12-05T00:00:00.000Z");
    expect(left.arithmetic.join(" ")).toContain("5 days left");
    expect(left.outputs).toEqual({ daysLeft: { value: 5, unit: "d" } });
    for (let h = -200; h <= 200; h += 7) {
      const r = at("2026-12-10T12:00:00Z", new Date(Date.parse("2026-12-10T12:00:00Z") + h * 3_600_000).toISOString());
      const [name, out] = Object.entries(r.outputs)[0]!;
      const n = Number(/(\d+) days? (left|overdue)/.exec(r.arithmetic[0]!)![1]);
      expect([name, out.value]).toEqual([r.status === "BLOCK" ? "daysOverdue" : "daysLeft", n]);
    }
  });
  it("the warning window is inclusive of exactly 7 days", () => {
    const at = (now: string) => C4.run(temp("2026-12-10T00:00:00Z"), [], { ...DEFAULT_CONFIG, now });
    expect(at("2026-12-03T00:00:00Z").notes).toHaveLength(1);
    expect(at("2026-12-02T23:59:59.999Z").notes).toHaveLength(0);
  });
});

describe("C4 time zones (C4-1.2.0)", () => {
  const cfg = (now: string, siteUtcOffset?: string) => ({ ...DEFAULT_CONFIG, now, ...(siteUtcOffset !== undefined ? { siteUtcOffset } : {}) });
  const run = (expiry: string, now: string, site?: string) => C4.run(temp(expiry), [], cfg(now, site));

  // P1: JavaScript reads "2026-12-11T03:00" in the server's time zone. On a
  // server in India that is 21:30Z on Dec 10, so a change that ended on
  // Dec 10 passed. A time with no offset names no instant: refuse it.
  it.each(["2026-12-11T03:00", "2026-12-11T03:00:00", "2026-12-11 03:00:00.000"])("is NEEDS_DATA for an evaluation time with no offset: %j", (now) => {
    for (const site of [undefined, "+05:30", "+00:00"]) {
      const r = run("2026-12-10", now, site);
      expect(r.status).toBe("NEEDS_DATA");
      expect(r.arithmetic.join(" ")).toMatch(/no UTC offset/);
    }
  });
  it("evaluate() refuses an evaluation time with no offset, or not in ISO 8601", () => {
    const p: Equipment[] = [{ tag: "V-201", kind: "vessel", design: {} }];
    for (const now of ["2026-12-11T03:00", "Dec 11 2026 03:00", "12/11/2026"]) {
      expect(() => evaluate(temp("2026-12-10"), p, { ...DEFAULT_CONFIG, now })).toThrow(EngineInputError);
    }
    expect(evaluate(temp("2026-12-10"), p, { ...DEFAULT_CONFIG, now: "2026-12-11T03:00+05:30" }).status).toBe("BLOCK");
  });
  it("refuses an evaluation time that is not ISO 8601 even with a zone in it", () => {
    expect(() => run("2026-12-10", "Fri, 11 Dec 2026 03:00:00 GMT", "+00:00")).toThrow(EngineInputError);
  });

  // P2: "approved until 2026-12-10" at a site in India ends at 00:00 IST on Dec 11.
  it("blocks at local midnight for a site at +05:30", () => {
    expect(run("2026-12-10", "2026-12-10T18:30:00.000Z", "+05:30").status).toBe("BLOCK");
    const before = run("2026-12-10", "2026-12-10T18:29:59.998Z", "+05:30");
    expect(before.status).toBe("PASS");
    expect(before.arithmetic.join(" ")).toContain("0 days left");
  });
  it("with no site offset, blocks a change in India that the UTC reading still passed at 04:30 IST", () => {
    const r = run("2026-12-10", "2026-12-10T23:00:00.000Z");
    expect(r.status).toBe("BLOCK");
    expect(r.arithmetic.join(" ")).toMatch(/UTC\+14:00/);
    expect(run("2026-12-10", "2026-12-10T09:59:59.998Z").status).toBe("PASS");
    expect(run("2026-12-10", "2026-12-10T09:59:59.999Z").status).toBe("BLOCK");
  });
  it("names the site offset it used", () => {
    expect(run("2026-12-31", "2026-12-05T00:00:00Z", "+05:30").arithmetic.join(" ")).toMatch(/site UTC offset \+05:30/);
  });
  it.each(["Asia/Kolkata", "IST", "+15:00", "-12:30", "+05:60", "5:30", "+0530", ""])("is NEEDS_DATA for a site offset it cannot read: %j", (site) => {
    const r = run("2026-12-10", "2026-12-05T00:00:00Z", site);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.arithmetic.join(" ")).toMatch(/site UTC offset/);
  });
  it("an expiry with its own offset does not depend on the site offset", () => {
    for (const site of [undefined, "+05:30", "-05:00"]) {
      expect(run("2026-12-10T00:00:00Z", "2026-12-09T23:59:59.999Z", site).status).toBe("PASS");
      expect(run("2026-12-10T00:00:00Z", "2026-12-10T00:00:00Z", site).status).toBe("BLOCK");
    }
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
    // Without the new flow, the record's 22 m3/h is for the 240 mm impeller.
    // The 260 mm one delivers more, so 22 is only a lower bound: it cannot
    // show 30 m3/h is enough (C5-1.1.0).
    const r2 = C5.run(swap("P-101"), p, DEFAULT_CONFIG);
    expect(r2.status).toBe("NEEDS_DATA");
    expect(r2.notes.join(" ")).toContain("flow at relieving pressure with this change in");
  });

  it("reads the flow on record as a lower bound when the change raises the curve, an upper bound when it does not (C5-1.1.0)", () => {
    const covered = (flow: number, cap: number) =>
      plant.map((e) => {
        if (e.tag === "E-101") return { ...e, reliefBasis: { psvTag: "PSV-101", scenariosCovered: ["blocked outlet: P-101"] } };
        if (e.tag === "PSV-101") return { ...e, design: { ...e.design, ratedCapacity: { value: cap, unit: "m3/h", source: "DATASHEET" as const } } };
        if (e.tag === "P-101") return { ...e, design: { ...e.design, flowAtRelievingPressure: { value: flow, unit: "m3/h", source: "VENDOR" as const } } };
        return e;
      });
    // Raised curve, record already above capacity: undersized whatever the new flow is.
    expect(C5.run(swap("P-101"), covered(31, 30), DEFAULT_CONFIG).status).toBe("BLOCK");
    // Raised curve, record below capacity: not enough to show it is large enough.
    expect(C5.run(swap("P-101"), covered(22, 30), DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
    // A higher speed raises it too.
    const faster: Change = { ...swap("P-101"), newSpec: { speed: { value: 3200, unit: "rpm", source: "USER" } } };
    const pFast = covered(22, 30).map((e) =>
      e.tag === "P-101" ? { ...e, design: { ...e.design, speed: { value: 2950, unit: "rpm", source: "VENDOR" as const }, shutoffHead: { value: 120, unit: "m", source: "VENDOR" as const } } } : e,
    );
    expect(C5.run(faster, pFast, DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
    // A slower speed does not: the record is an upper bound and decides.
    const slower: Change = { ...faster, newSpec: { speed: { value: 2900, unit: "rpm", source: "USER" } } };
    expect(C5.run(slower, pFast, DEFAULT_CONFIG).status).toBe("PASS");
    // A higher suction pressure or a denser liquid leaves less head to make up,
    // so the pump delivers more at the relieving pressure (C5-1.2.0).
    for (const [field, value, unit, status] of [["suctionPressureMax", 1.9, "barg", "NEEDS_DATA"], ["densityMax", 900, "kg/m3", "NEEDS_DATA"], ["suctionPressureMax", 1.4, "barg", "PASS"], ["densityMax", 849, "kg/m3", "PASS"]] as const) {
      const c: Change = { ...swap("P-101"), newSpec: { [field]: { value, unit, source: "USER" } } };
      expect(C5.run(c, pFast, DEFAULT_CONFIG).status, `${field} ${value}`).toBe(status);
    }
  });

  it("refuses a negative flow or a capacity of zero or less where it compares them, as input (C5-1.0.1)", () => {
    const covered = (flow: number, cap = 30) =>
      plant.map((e) => {
        if (e.tag === "E-101") return { ...e, reliefBasis: { psvTag: "PSV-101", scenariosCovered: ["blocked outlet: P-101"] } };
        if (e.tag === "PSV-101") return { ...e, design: { ...e.design, ratedCapacity: { value: cap, unit: "m3/h", source: "DATASHEET" as const } } };
        if (e.tag === "P-101") return { ...e, design: { ...e.design, flowAtRelievingPressure: { value: flow, unit: "m3/h", source: "VENDOR" as const } } };
        return e;
      });
    // On the record as well as in the change.
    expect(() => C5.run(swap("P-101"), covered(-22), DEFAULT_CONFIG)).toThrow(EngineInputError);
    expect(() => C5.run(swap("P-101"), covered(22, 0), DEFAULT_CONFIG)).toThrow(/PSV-101: rated capacity must be positive/);
    expect(() => evaluate(swap("P-101"), covered(-22))).toThrow(/flow at relieving pressure cannot be negative/);
    // Zero flow is real (shutoff below the relieving pressure) and stays valid, given for the new impeller.
    const zero = swap("P-101");
    zero.newSpec["flowAtRelievingPressure"] = { value: 0, unit: "m3/h", source: "VENDOR" };
    expect(C5.run(zero, covered(22), DEFAULT_CONFIG).status).toBe("PASS");
    // P-102's swap stays below E-102's design pressure: C5 never reads the flow, so it is not refused.
    const p102 = plant.map((e) =>
      e.tag === "P-102" ? { ...e, design: { ...e.design, flowAtRelievingPressure: { value: -5, unit: "m3/h", source: "VENDOR" as const } } } : e,
    );
    expect(C5.run(swap("P-102"), p102, DEFAULT_CONFIG).status).toBe("PASS");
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

// Review finding F5: "show the maths" lists every input a check read, so the
// verdict can be redone by hand from the drawer alone.
describe("inputs a reviewer needs to redo C1, C2, C4 and C5 (F5)", () => {
  const run = (c: Change) => evaluate(c, plant, DEFAULT_CONFIG, undefined, new Date("2026-12-05T00:00:00Z"));
  const result = (c: Change, id: string) => run(c).results.find((r) => r.checkId === id)!;

  it("C1 lists the old value beside the new one", () => {
    const c1 = result(swap("P-101"), "C1");
    expect(c1.inputs["impellerDiameter"]).toMatchObject({ value: 240, unit: "mm" });
    expect(c1.inputs["impellerDiameter.new"]).toMatchObject({ value: 260, unit: "mm" });
  });

  it("C1 lists text fields, old and new, as text", () => {
    const c: Change = { ...swap("P-101", 240), oldSpec: { material: "CS" }, newSpec: { impellerDiameter: { value: 240, unit: "mm" }, material: " SS316 " } };
    expect(result(c, "C1").textInputs).toEqual({
      material: { value: "CS", source: "USER", ref: "old value given in the change, not on the plant record" },
      "material.new": { value: "SS316" },
    });
  });

  it("C4 lists the expiry as entered, the instant it means and the evaluation time", () => {
    const c4 = run(temp("2026-12-01")).results.find((r) => r.checkId === "C4")!;
    expect(c4.textInputs).toEqual({
      // No site offset set: the date ends at UTC+14:00 (C4-1.2.0).
      expiry: { value: "2026-12-01", source: "USER", ref: "read as 2026-12-01T09:59:59.999Z" },
      now: { value: "2026-12-05T00:00:00.000Z", ref: "evaluation time" },
    });
  });

  it("C4 lists the site UTC offset when one is set", () => {
    const c4 = evaluate(temp("2026-12-01"), plant, { ...DEFAULT_CONFIG, siteUtcOffset: "+05:30" }, undefined, new Date("2026-12-05T00:00:00Z"))
      .results.find((r) => r.checkId === "C4")!;
    expect(c4.textInputs).toEqual({
      expiry: { value: "2026-12-01", source: "USER", ref: "read as 2026-12-01T18:29:59.999Z" },
      siteUtcOffset: { value: "+05:30", ref: "site UTC offset" },
      now: { value: "2026-12-05T00:00:00.000Z", ref: "evaluation time" },
    });
  });

  it("C5 lists the relief scenarios it compared with 'blocked outlet: <pump>'", () => {
    const c5 = result(swap("P-101"), "C5");
    expect(c5.arithmetic.join(" ")).toContain("relief basis invalidated");
    expect(c5.textInputs?.["E-101.reliefBasis.scenariosCovered"]).toEqual({ value: "fire; tube rupture", ref: "relief basis of PSV-101" });
  });

  it("C2 marks g as a constant of the method, not a value someone entered", () => {
    expect(DEFAULT_CONFIG.g.source).toBe("CONSTANT");
    expect(result(swap("P-101"), "C2").inputs["g"]).toMatchObject({ value: 9.81, source: "CONSTANT" });
  });
});
