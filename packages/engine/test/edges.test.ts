/**
 * Times, C3, C4, C6, the joint check and evaluate() at the edges no vector
 * sits on. The mutation run (packages/engine/mutation) listed these rows.
 */
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, type Measured, C3, C4, C6, DEFAULT_CONFIG, EngineInputError, evaluate, evaluateJoint, parseExpiry } from "../src/index.ts";
import { sameValue } from "../src/joint.ts";
import { isRealDate, parseInstant, readIsoTime, siteOffsetMinutes } from "../src/time.ts";

const m = (value: number, unit: string, source: Measured["source"] = "DATASHEET"): Measured => ({ value, unit, source });
const change = (assetTag: string, newSpec: Record<string, unknown>, more: Partial<Change> = {}): Change => ({ id: "c", assetTag, type: "permanent", oldSpec: {}, newSpec: newSpec as Change["newSpec"], ...more });
const NOW = new Date("2026-12-12T00:00:00Z");

describe("times", () => {
  it("takes the last second of a day and refuses the one after", () => {
    expect(readIsoTime("2026-12-11T23:59:59Z")).toEqual({ day: "2026-12-11", text: "2026-12-11T23:59:59Z", offset: "Z" });
    expect(readIsoTime("2026-12-11 03:00")).toEqual({ day: "2026-12-11", text: "2026-12-11T03:00", offset: undefined });
    for (const bad of ["2026-12-11T24:00:00Z", "2026-12-11T23:60:00Z", "2026-12-11T23:59:60Z", "2026-02-30T00:00:00Z"]) expect(readIsoTime(bad), bad).toBeUndefined();
    expect([isRealDate("2028-02-29"), isRealDate("2026-02-29")]).toEqual([true, false]);
  });

  it("refuses an offset no clock can have, instead of an invalid date", () => {
    expect(() => parseInstant("2026-12-11T03:00+99:00")).toThrow(EngineInputError);
    expect(() => parseExpiry("2026-12-11T03:00+99:00")).toThrow(EngineInputError);
    expect(parseInstant("2026-12-11T03:00+05:30")?.toISOString()).toBe("2026-12-10T21:30:00.000Z");
  });

  it("reads site offsets from -12:00 to +14:00, to the minute", () => {
    expect(["+14:00", "-12:00", "+05:30", "-03:30", "+00:59", "+00:00"].map(siteOffsetMinutes)).toEqual([840, -720, 330, -210, 59, 0]);
    expect(["+14:01", "-12:01", "+05:60", "-00:00", "5:30"].map(siteOffsetMinutes)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(() => parseExpiry("2026-12-11", "IST")).toThrow("site UTC offset is not");
  });
});

describe("evaluate", () => {
  const plant: Equipment[] = [{ tag: "P-1", kind: "pump", design: { impellerDiameter: m(240, "mm") } }, { tag: "T-1", kind: "vessel", design: {} }];

  it("refuses an invalid clock", () => {
    expect(() => evaluate(change("P-1", {}), plant, DEFAULT_CONFIG, undefined, new Date(Number.NaN))).toThrow(EngineInputError);
    expect(() => evaluateJoint(change("P-1", {}), [], plant, DEFAULT_CONFIG, new Date(Number.NaN))).toThrow(EngineInputError);
  });

  it("with nothing checked, says whether the asset is unknown and suggests the tag it nearly matches", () => {
    const only = (tag: string) => evaluate(change(tag, {}), plant, DEFAULT_CONFIG, [], NOW).results;
    expect(only("P-1")).toMatchObject([{ checkId: "INPUT", status: "NEEDS_DATA", estimate: false, arithmetic: [expect.stringContaining("No check applies")], notes: [] }]);
    expect(only("p-1 ")).toMatchObject([{ arithmetic: [expect.stringContaining("not in the plant model")], notes: ["Did you mean P-1? Tags must match exactly."] }]);
    expect(only("X-9")).toMatchObject([{ arithmetic: [expect.stringContaining("not in the plant model")], notes: [] }]);
  });

  it("a unit slip is not an estimate", () => {
    expect(evaluate(change("P-1", { impellerDiameter: m(2400, "mm") }), plant, DEFAULT_CONFIG, undefined, NOW).results.find((r) => r.checkId === "UNITS")).toMatchObject({ status: "NEEDS_DATA", estimate: false });
  });
});

describe("C3 at its edges", () => {
  const vessel = (design: Record<string, Measured>, psvTag: string | null = "PSV-1"): Equipment => ({ tag: "V-1", kind: "vessel", design, ...(psvTag ? { reliefBasis: { psvTag, scenariosCovered: [] } } : {}) });
  const psv = (set: Measured): Equipment => ({ tag: "PSV-1", kind: "psv", design: { setPressure: set } });
  const run = (plant: Equipment[], newSpec: Record<string, unknown>, tag = "V-1") => C3.run(change(tag, newSpec), plant, DEFAULT_CONFIG);
  const layers = { designPressure: m(14, "barg"), tripHighHigh: m(10, "barg") };

  it("relief set equal to design is in order; a trip equal to the set pressure is not", () => {
    expect(run([vessel(layers), psv(m(14, "barg"))], { alarmHigh: m(9, "barg") })).toMatchObject({ status: "PASS", estimate: false });
    expect(run([vessel({ ...layers, tripHighHigh: m(14, "barg") }), psv(m(14, "barg"))], { alarmHigh: m(9, "barg") }).status).toBe("BLOCK");
    expect(run([vessel({ ...layers, designPressure: m(0, "Pa") }, null)], { alarmHigh: m(0, "Pa") }).status).toBe("BLOCK");
  });

  it("the simmer note starts above 90% of the set pressure as gauge, and needs a set pressure above atmospheric", () => {
    const simmer = (op: Measured, set: Measured) => run([vessel({ designPressure: m(300, "barg") }), psv(set)], { operatingPressureMax: op }).notes.filter((n) => n.startsWith("Operating max"));
    expect(simmer(m(9, "barg"), m(10, "barg"))).toEqual([]);
    expect(simmer(m(9.004, "barg"), m(10, "barg"))).toEqual([expect.stringContaining("90.0% of PSV-1")]);
    expect(simmer(m(181, "barg"), m(200, "barg"))).toHaveLength(1);
    expect(simmer(m(179, "barg"), m(200, "barg"))).toEqual([]);
    expect(simmer(m(-0.5, "barg"), m(0, "barg"))).toEqual([]);
    expect(simmer(m(1, "barg"), m(0, "barg"))).toEqual([]);
  });

  it("without a relief device the note says so, and names no missing valve", () => {
    const r = run([vessel(layers, null)], { alarmHigh: m(9, "barg") });
    expect(r.status).toBe("PASS");
    expect(r.notes).toContain("V-1 has no relief device on record, so no set pressure is compared.");
  });

  it("says where a misplaced value belongs, and only when there is one", () => {
    const plant = [vessel(layers), psv(m(12, "barg"))];
    const fine = run(plant, { alarmHigh: m(9, "barg") });
    expect([...fine.notes, ...fine.arithmetic].join()).not.toMatch(/Not checked|not compared/);
    expect(run(plant, { setPressure: m(12, "barg") })).toMatchObject({ status: "NEEDS_DATA", notes: expect.arrayContaining([expect.stringContaining("Not checked: setPressure belongs on its relief valve")]) });
  });

  it("refuses what it cannot read", () => {
    expect(() => run([vessel(layers)], { alarmHigh: 9 })).toThrow("alarmHigh must be a pressure with a unit");
    expect(() => run([vessel(layers)], { alarmHigh: m(9, "cubit") })).toThrow(EngineInputError);
    expect(() => run([vessel(layers)], { alarmHigh: m(9, "barg") }, "V-9")).toThrow("Unknown equipment V-9");
  });
});

describe("C6 at its edges", () => {
  const line = (design: Record<string, unknown> = {}): Equipment[] => [{
    tag: "L-1", kind: "line",
    design: { canBeBlockedIn: true, blockedInPressure: m(5, "barg"), blockedInTemperature: m(20, "degC"), maxTemperature: m(30, "degC"), thermalExpansionCoeff: m(0.001, "1/K"), compressibility: m(1e-9, "1/Pa"), designPressure: m(110, "barg"), ...design } as unknown as Equipment["design"],
    reliefBasis: { psvTag: "PSV-1", scenariosCovered: [] },
  }, { tag: "PSV-1", kind: "psv", design: {} }];
  const run = (plant: Equipment[], newSpec: Record<string, unknown> = { canBeBlockedIn: true }) => C6.run(change("L-1", newSpec), plant, DEFAULT_CONFIG);

  it("reports the rise and the final pressure: 0.001/1e-9 × 10 K = 100 bar on 5 barg", () => {
    const r = run(line());
    expect(r.status).toBe("PASS");
    expect(r.outputs["pressureRise"]).toEqual({ value: expect.closeTo(100, 9), unit: "bar" });
    expect(r.outputs["finalPressure"]).toEqual({ value: expect.closeTo(105, 9), unit: "barg" });
    expect(Object.keys(r.inputs).sort()).toEqual(["L-1.blockedInPressure", "L-1.blockedInTemperature", "L-1.compressibility", "L-1.designPressure", "L-1.maxTemperature", "L-1.thermalExpansionCoeff"]);
  });

  it("lists only the inputs it has", () => {
    expect(Object.keys(run(line({ blockedInPressure: undefined })).inputs)).not.toContain("L-1.blockedInPressure");
  });

  it("blocks with warming, and the limit and the value are in barg", () => {
    const r = run(line({ designPressure: m(80, "barg") }));
    expect(r).toMatchObject({ status: "BLOCK", limitHit: { limit: { value: expect.closeTo(80, 9) }, value: { value: expect.closeTo(105, 9) } } });
    expect(r.notes[0]).toContain("Add thermal relief to L-1");
    expect(r.arithmetic.join()).toContain("ΔT = 30.0 degC");
  });

  it("closed in at the design pressure blocks before any warming, and says so", () => {
    const r = run(line({ maxTemperature: m(20, "degC"), designPressure: m(0, "barg"), blockedInPressure: m(0, "barg") }));
    expect(r.status).toBe("BLOCK");
    expect(r.notes[0]).toContain("would be closed in at or above its design pressure");
    expect(r.arithmetic.join()).toContain("does not warm after closing in");
  });

  it("with thermal relief, quotes the rise it would have had, only when the section warms", () => {
    const relieved = (design = {}) => { const p = line(design); p[0]!.reliefBasis!.scenariosCovered = ["Thermal Expansion"]; return run(p); };
    expect(relieved().arithmetic).toEqual(["L-1: Δp = β/κ · ΔT = 100.00 bar if closed in without relief.", expect.stringContaining("PSV-1")]);
    expect(relieved({ maxTemperature: m(20, "degC") }).arithmetic).toHaveLength(1);
  });

  it("refuses a bulk modulus of zero, takes one under a pascal, and refuses what it cannot read", () => {
    expect(() => run(line(), { bulkModulus: m(0, "Pa") })).toThrow("bulk modulus must be positive");
    expect(run(line(), { bulkModulus: m(0.5, "Pa") }).status).toBe("PASS");
    expect(() => run(line(), { blockedInPressure: 5 })).toThrow("blockedInPressure must be a value with a unit");
    expect(() => run(line(), { blockedInPressure: m(5, "cubit") })).toThrow(EngineInputError);
    expect(() => run(line(), { reliefBasis: "PSV-1" })).toThrow("reliefBasis must be a relief valve tag and a list of scenarios");
  });
});

it("C4 is never an estimate", () => {
  expect(C4.run(change("P-1", {}, { type: "temporary", expiry: "2026-12-31" }), [], { ...DEFAULT_CONFIG, now: NOW.toISOString() }).estimate).toBe(false);
});

describe("joint check details", () => {
  it("compares JSON values by type and content", () => {
    expect(sameValue([], {})).toBe(false);
    expect(sameValue({}, [])).toBe(false);
    expect(sameValue([1, 2], [1, 2])).toBe(true);
    expect(sameValue([1, 2], [1, 3])).toBe(false);
    expect(sameValue([1], [1, 2])).toBe(false);
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameValue({ a: 1 }, { b: 1 })).toBe(false);
  });

  const plant: Equipment[] = [
    { tag: "P-1", kind: "pump", downstream: ["E-1"], design: { suctionPressureMax: m(1.5, "barg"), densityMax: m(850, "kg/m3"), shutoffHead: m(95, "m", "VENDOR"), impellerDiameter: m(240, "mm") } },
    { tag: "E-1", kind: "exchanger", design: { designPressure: m(10, "barg") } },
  ];
  const on = (id: string, tag: string, newSpec: Record<string, unknown>) => change(tag, newSpec, { id });
  const joint = (a: Change, b: Change) => evaluateJoint(a, [b], plant, DEFAULT_CONFIG, NOW);

  it("names what compounds, in order, and nothing when nothing does", () => {
    const r = joint(on("a", "P-1", { suctionPressureMax: m(1.8, "barg") }), on("b", "P-1", { densityMax: m(890, "kg/m3") }));
    expect(r.status).toBe("BLOCK");
    expect(r.arithmetic.slice(-2)).toEqual(["C2 on P-1: a NEEDS_MOC, b NEEDS_MOC alone, BLOCK together.", "C5 on P-1: a PASS, b PASS alone, BLOCK together."]);
    expect(r.runs[0]!.result.arithmetic.slice(0, 2)).toEqual(["Combined state of P-1: a + b.", "Alone: a NEEDS_MOC, b NEEDS_MOC. Together: BLOCK."]);
    const none = joint(on("a", "P-1", { suctionPressureMax: m(1.5, "barg") }), on("b", "P-1", { densityMax: m(850, "kg/m3") }));
    expect(none.status).toBe("PASS");
    expect(none.arithmetic.join()).not.toContain("together.");
    expect(none.arithmetic.join()).not.toContain("nothing compounds");
  });

  it("a pump change and a derated exchanger compound, though each item carries one change", () => {
    const r = joint(on("a", "P-1", { suctionPressureMax: m(1.8, "barg") }), on("b", "E-1", { designPressure: m(9.5, "barg"), material: "SS316" }));
    expect(r.status).toBe("BLOCK");
    expect(r.arithmetic).toContain("C2 on P-1: a NEEDS_MOC alone, BLOCK together.");
    expect(r.runs.find((x) => x.result.checkId === "C2")!.result.arithmetic[0]).toBe("Combined state of P-1: a, with E-1.designPressure = 9.5 barg (b).");
  });

  it("proposed setpoints are merged and checked too", () => {
    const vessel: Equipment[] = [{ tag: "V-1", kind: "vessel", design: { alarmHigh: m(8, "barg"), tripHighHigh: m(10, "barg"), designPressure: m(14, "barg") } }];
    const set = (id: string, proposedSetpoints: Record<string, Measured>) => change("V-1", {}, { id, proposedSetpoints });
    const r = evaluateJoint(set("a", { alarmHigh: m(9.5, "barg") }), [set("b", { tripHighHigh: m(9, "barg") })], vessel, DEFAULT_CONFIG, NOW);
    expect(r.status).toBe("BLOCK");
    expect(r.arithmetic).toContain("C3 on V-1: a PASS, b PASS alone, BLOCK together.");
  });

  it("says so when no pressure check applies", () => {
    const r = joint(on("a", "P-1", { sealType: "single" }), on("b", "P-1", { bearing: "ball" }));
    expect(r).toMatchObject({ status: "PASS", runs: [] });
    expect(r.arithmetic.at(-1)).toContain("No pressure check applies");
  });

  it("a field named like one of Object's own is a field with nothing on record", () => {
    const r = joint(on("a", "P-1", { toString: "x" }), on("b", "P-1", { toString: "y" }));
    expect(r.conflicts).toEqual(['P-1.toString: a sets "x", b sets "y"; one item cannot have both']);
  });

  it("uses the machine's clock only when no time is given", () => {
    const a = on("a", "P-1", { sealType: "single" });
    expect(evaluateJoint(a, [], plant, { ...DEFAULT_CONFIG, now: "2026-01-01T00:00:00Z" }).computedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(evaluateJoint(a, [], plant, { ...DEFAULT_CONFIG, now: "2026-01-01T00:00:00Z" }, NOW).computedAt).toBe(NOW.toISOString());
  });
});
