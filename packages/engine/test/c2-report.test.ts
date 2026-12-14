/** What C2 writes beside its verdict: the inputs it read, the notes, the estimate flag and the item it names. */
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, type Measured, C2, DEFAULT_CONFIG, EngineInputError } from "../src/index.ts";

const m = (value: number, unit: string, source: Measured["source"] = "DATASHEET"): Measured => ({ value, unit, source });
const pump = (design: Record<string, Measured | undefined> = {}, downstream: string[] | undefined = ["E-1"]): Equipment => {
  const all = { suctionPressureMax: m(1.5, "barg"), densityMax: m(850, "kg/m3"), shutoffHead: m(95, "m", "VENDOR"), impellerDiameter: m(240, "mm", "VENDOR"), speed: m(2950, "rpm"), ...design };
  return { tag: "P-1", kind: "pump", ...(downstream ? { downstream } : {}), design: Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as Equipment["design"] };
};
const item = (tag: string, limit?: Measured): Equipment => ({ tag, kind: "vessel", design: limit ? { designPressure: limit } : {} });
const run = (newSpec: Record<string, unknown>, plant: Equipment[] = [pump(), item("E-1", m(100, "barg"))], tag = "P-1") =>
  C2.run({ id: "c", assetTag: tag, type: "permanent", oldSpec: {}, newSpec: newSpec as Change["newSpec"] }, plant, DEFAULT_CONFIG);
const AFFINITY = "Shutoff head is an affinity-law estimate. Enter the vendor curve value for a firm verdict.";
const estimates = (...keys: string[]) => `Inputs marked ESTIMATE: ${keys.join(", ")}. Confirm them for a firm verdict.`;

describe("inputs C2 lists", () => {
  it("the record's value when the change is silent, the change's value when it is not", () => {
    const r = run({ impellerDiameter: m(250, "mm") });
    expect(Object.keys(r.inputs).sort()).toEqual(["E-1.designPressure", "densityMax", "g", "impellerDiameter", "impellerDiameter.new", "shutoffHead", "speed", "suctionPressureMax"]);
    expect([r.inputs["suctionPressureMax"], r.inputs["densityMax"]]).toEqual([m(1.5, "barg"), m(850, "kg/m3")]);
    const n = run({ suctionPressureMax: m(2, "barg"), densityMax: m(900, "kg/m3"), speed: m(3000, "rpm") });
    expect([n.inputs["suctionPressureMax"], n.inputs["densityMax"], n.inputs["speed.new"]]).toEqual([m(2, "barg"), m(900, "kg/m3"), m(3000, "rpm")]);
    expect(r.textInputs).toBeUndefined();
  });

  it("no speed at all when none is on record", () => {
    expect(Object.keys(run({ impellerDiameter: m(250, "mm") }, [pump({ speed: undefined }), item("E-1", m(100, "barg"))]).inputs).filter((k) => k.startsWith("speed"))).toEqual([]);
  });

  it("refuses an unknown pump, and a bare number by name", () => {
    expect(() => run({ impellerDiameter: m(250, "mm") }, undefined, "P-9")).toThrow("Unknown equipment P-9");
    expect(() => run({ impellerDiameter: 250 })).toThrow("new impellerDiameter must be a number with a unit, got 250");
    expect(() => run({ impellerDiameter: m(250, "cubit") })).toThrow(EngineInputError);
  });
});

describe("the vendor-head cross-check", () => {
  const vendor = (head: number, design = {}, more = {}) => run({ shutoffHead: m(head, "m", "VENDOR"), ...more }, [pump(design), item("E-1", m(100, "barg"))]);
  const ref = (v: number) => ({ shutoffHead: m(v, "m", "VENDOR") });

  it("exactly 25% away is consistent, more is unconfirmed", () => {
    expect(vendor(125, ref(100)).status).toBe("PASS");
    expect(vendor(125.1, ref(100)).status).toBe("NEEDS_DATA");
  });

  it("works below one metre, and at zero", () => {
    expect(vendor(0.5, ref(0.5)).status).toBe("PASS");
    expect(vendor(0, ref(0)).status).toBe("PASS");
    const r = vendor(5, ref(0));
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes.join()).toContain("by an unbounded amount");
  });

  it("is skipped only for a new speed with no speed on record", () => {
    const checked = (r: ReturnType<typeof run>) => r.arithmetic.some((l) => l.includes("vs affinity estimate"));
    expect(checked(vendor(95, {}, { speed: m(2950, "rpm") }))).toBe(true);
    expect(checked(vendor(95, { speed: undefined }))).toBe(true);
    expect(checked(vendor(95, { speed: undefined }, { speed: m(2950, "rpm") }))).toBe(false);
  });
});

describe("estimates", () => {
  it("notes the affinity law only when it was used", () => {
    expect(run({ impellerDiameter: m(250, "mm") }).notes).toEqual([AFFINITY]);
    expect(run({ shutoffHead: m(95, "m", "VENDOR") }).notes).toEqual([]);
    expect(run({ densityMax: m(850, "kg/m3") }).notes).toEqual([]);
  });

  it("names every estimated input the verdict rests on, and no other", () => {
    const guess = { impellerDiameter: m(240, "mm", "ESTIMATE"), speed: m(2950, "rpm", "ESTIMATE") };
    const plant = [pump(guess), item("E-1", m(100, "barg", "ESTIMATE"))];
    expect(run({ impellerDiameter: m(250, "mm", "ESTIMATE"), speed: m(3000, "rpm", "ESTIMATE") }, plant).notes).toEqual([AFFINITY, estimates("impellerDiameter", "impellerDiameter.new", "speed", "speed.new", "E-1.designPressure")]);
    expect(run({ impellerDiameter: m(250, "mm") }, [pump({ impellerDiameter: guess.impellerDiameter, speed: undefined }), item("E-1", m(100, "barg"))]).notes).toEqual([AFFINITY, estimates("impellerDiameter")]);
    // The head is not scaled here, so the diameter and speed on record do not matter.
    expect(run({ densityMax: m(850, "kg/m3") }, [pump(guess), item("E-1", m(100, "barg"))])).toMatchObject({ estimate: false, notes: [] });
  });

  it("exactly at the edge of the band is still too close", () => {
    const at = (bar: number) => run({ suctionPressureMax: m(bar, "barg", "ESTIMATE"), shutoffHead: m(0, "m", "VENDOR") }, [pump({ shutoffHead: m(0, "m", "VENDOR") }), item("E-1", m(10, "barg"))]).status;
    expect(DEFAULT_CONFIG.estimateBand).toBe(0.1);
    expect([at(9), at(8.99)]).toEqual(["NEEDS_DATA", "PASS"]);
  });
});

describe("the items it compares with", () => {
  const change = { densityMax: m(850, "kg/m3") }; // 9.42 barg

  it("with nothing downstream, says what to add", () => {
    for (const d of [[], undefined]) {
      const r = run(change, [{ ...pump({}, []), ...(d ? { downstream: d } : {}) }]);
      expect(r.status).toBe("NEEDS_DATA");
      expect(r.arithmetic.at(-1)).toContain("P-1 has no downstream equipment on record");
      expect(r.notes).toEqual(["Add the equipment downstream of P-1 and its design pressure, then re-run."]);
      expect(r.outputs["exceedProbability"]).toBeUndefined();
    }
  });

  it("with a design pressure missing, asks for that one, and not for equipment", () => {
    const r = run(change, [pump({}, ["E-1", "E-2", "E-3"]), item("E-1", m(100, "barg")), item("E-2")]);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes).toEqual(["Add the design pressure of E-2, E-3 (not in the plant model) (datasheet or nameplate) and re-run."]);
    expect(r.arithmetic.join()).not.toContain("no downstream equipment");
    const alone = run(change, [pump({}, ["E-2"]), item("E-2")]);
    expect(alone.notes).toEqual(["Add the design pressure of E-2 (datasheet or nameplate) and re-run."]);
    expect(alone.arithmetic.join()).not.toContain("no downstream equipment");
  });

  it("a vendor head in doubt does not ask for a design pressure that is there", () => {
    const r = run({ shutoffHead: m(200, "m", "VENDOR") });
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes).toEqual([expect.stringContaining("differs from the affinity-law estimate")]);
  });

  it("a limit exceeded wins over one missing; of equals, the first on record is named", () => {
    const r = run(change, [pump({}, ["E-1", "E-2", "E-3"]), item("E-1", m(9, "barg")), item("E-2", m(9, "barg")), item("E-3")]);
    expect(r.status).toBe("BLOCK");
    expect(r.limitHit?.name).toBe("E-1 design pressure");
    expect(r.notes).toEqual(["E-1 can now see more than its design pressure on a blocked outlet. Check its relief basis (C5)."]);
    expect(r.arithmetic.some((l) => l.startsWith("P(exceed E-1 design pressure)"))).toBe(true);
    expect(run(change).notes).toEqual([]);
  });
});

describe("above design, carried by the relief valve", () => {
  const plant = (flowOnRecord: boolean): Equipment[] => [
    pump(flowOnRecord ? { flowAtRelievingPressure: m(18, "m3/h", "VENDOR") } : {}),
    { ...item("E-1", m(9, "barg")), reliefBasis: { psvTag: "PSV-1", scenariosCovered: ["blocked outlet: P-1"] } },
    { tag: "PSV-1", kind: "psv", design: { setPressure: m(9, "barg"), ratedCapacity: m(20, "m3/h") } },
  ];
  const flow = { flowAtRelievingPressure: m(18, "m3/h", "VENDOR") };

  it("firm: NEEDS_MOC, naming the valve", () => {
    const r = run({ densityMax: m(850, "kg/m3"), ...flow }, plant(false));
    expect(r).toMatchObject({ status: "NEEDS_MOC", textInputs: { "E-1.carriedBy": { value: "PSV-1" } } });
    expect(r.limitHit).toBeUndefined();
    expect(r.notes).toEqual(["E-1 relies on PSV-1, not on its design pressure, for a blocked outlet from P-1. The MOC review must confirm that relief basis."]);
  });

  it("a new impeller on the flow already on record: asks for the flow with the change in", () => {
    const r = run({ impellerDiameter: m(245, "mm"), shutoffHead: m(99, "m", "VENDOR") }, plant(true));
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes).toEqual([expect.stringContaining("flow at relieving pressure with this change in")]);
  });

  it("on an estimate: NEEDS_DATA, and no valve is said to carry it", () => {
    const r = run({ densityMax: m(850, "kg/m3", "ESTIMATE"), ...flow }, plant(false));
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.textInputs).toBeUndefined();
  });
});
