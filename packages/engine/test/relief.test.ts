/**
 * The relief rule C5 and C2 share, one row at a time, and the boundaries the
 * vectors do not sit on. The mutation run (packages/engine/mutation) found
 * these rows held only by the Python verifiers.
 */
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, type Measured, C5, DEFAULT_CONFIG, EngineInputError } from "../src/index.ts";
import { atOrAbove, blockedOutletRelief, coversBlockedOutlet, raisesFlow, toQ } from "../src/checks/relief.ts";
import { q } from "../src/units.ts";

const m = (value: number, unit: string, source: Measured["source"] = "DATASHEET"): Measured => ({ value, unit, source });

function plantWith(psv: Record<string, Measured> | null = { setPressure: m(10, "barg"), ratedCapacity: m(20, "m3/h") }): Equipment[] {
  const plant: Equipment[] = [
    {
      tag: "P-1",
      kind: "pump",
      downstream: ["E-1"],
      design: {
        suctionPressureMax: m(1.5, "barg"),
        densityMax: m(850, "kg/m3"),
        shutoffHead: m(95, "m", "VENDOR"),
        impellerDiameter: m(240, "mm", "VENDOR"),
        flowAtRelievingPressure: m(18, "m3/h", "VENDOR"),
      },
    },
    { tag: "E-1", kind: "exchanger", design: { designPressure: m(10, "barg") }, reliefBasis: { psvTag: "PSV-1", scenariosCovered: ["blocked outlet: P-1"] } },
  ];
  if (psv) plant.push({ tag: "PSV-1", kind: "psv", design: psv });
  return plant;
}

const change = (newSpec: Change["newSpec"]): Change => ({ id: "c", assetTag: "P-1", type: "permanent", oldSpec: {}, newSpec });
const VENDOR_260 = { impellerDiameter: m(260, "mm", "USER"), shutoffHead: m(110, "m", "VENDOR") };

function relief(plant: Equipment[], newSpec: Change["newSpec"] = VENDOR_260) {
  const eq = plant.find((e) => e.tag === "E-1")!;
  return blockedOutletRelief({ change: change(newSpec), plant, pump: plant[0]!, eq, designPressure: toQ(eq.design["designPressure"]!), head: "E-1:" }, {}, {});
}

describe("relief rule, row by row", () => {
  it("a valve missing from the plant, or with no set pressure, is NEEDS_DATA", () => {
    expect(relief(plantWith(null))).toMatchObject({ status: "NEEDS_DATA", line: expect.stringContaining("not in the plant model") });
    expect(relief(plantWith({ ratedCapacity: m(20, "m3/h") }))).toMatchObject({ status: "NEEDS_DATA", line: expect.stringContaining("no set pressure on record") });
  });

  it("names exactly the numbers that are missing", () => {
    const noFlow = plantWith();
    delete noFlow[0]!.design["flowAtRelievingPressure"];
    expect(relief(noFlow)).toMatchObject({ status: "NEEDS_DATA", line: expect.stringMatching(/missing P-1 flow at relieving pressure\.$/) });
    expect(relief(plantWith({ setPressure: m(10, "barg") }))).toMatchObject({ status: "NEEDS_DATA", line: expect.stringMatching(/missing PSV-1\.ratedCapacity\.$/) });
    const neither = plantWith({ setPressure: m(10, "barg") });
    delete neither[0]!.design["flowAtRelievingPressure"];
    expect(relief(neither).line).toMatch(/missing PSV-1\.ratedCapacity and P-1 flow at relieving pressure\.$/);
  });

  // 250 with no unit on a 20 m3/h valve was dropped, and the 18 m3/h on record credited in its place.
  it("a flow the change gives that cannot be read is refused, never replaced by the record's", () => {
    for (const bad of [250, "250 m3/h", null, { value: "250", unit: "m3/h" }, { value: 250 }, m(Number.NaN, "m3/h"), m(1100, "gpm")]) {
      expect(() => relief(plantWith(), { suctionPressureMax: m(1.5, "barg"), flowAtRelievingPressure: bad }), JSON.stringify(bad)).toThrow(EngineInputError);
      expect(() => relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: bad }), JSON.stringify(bad)).toThrow("P-1: new flowAtRelievingPressure");
    }
  });

  it("anything but a volume flow on either side cannot be compared: NEEDS_DATA", () => {
    expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(20, "kg/m3") })).status).toBe("NEEDS_DATA");
    expect(relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: m(18, "kg/m3", "USER") }).status).toBe("NEEDS_DATA");
  });

  it("a set pressure or a flow exactly at its limit is covered; just over is not", () => {
    expect(relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: m(18, "m3/h", "VENDOR") }).status).toBe("PASS"); // set 10.0 = design 10.0
    expect(relief(plantWith({ setPressure: m(10.001, "barg"), ratedCapacity: m(20, "m3/h") })).status).toBe("BLOCK");
    const given = { ...VENDOR_260, flowAtRelievingPressure: m(18, "m3/h", "VENDOR") };
    expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(18, "m3/h") }), given).status).toBe("PASS");
    expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17.999, "m3/h") }), given).status).toBe("BLOCK");
  });

  it("zero flow is valid: the pump's shutoff is below the relieving pressure", () => {
    expect(relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: m(0, "m3/h", "VENDOR") }).status).toBe("PASS");
  });

  it("a flow given below the record, on a change that only raises the flow, is not credited (C5-1.2.1)", () => {
    // Record 18 m3/h. A 1.8 typed for 18 would pass a 17 m3/h valve; the record is the lower bound.
    const slip = { ...VENDOR_260, flowAtRelievingPressure: m(1.8, "m3/h", "VENDOR") };
    expect(relief(plantWith(), slip)).toMatchObject({ status: "NEEDS_DATA", staleFlow: true, note: expect.stringContaining("nothing in this change lowers it") });
    expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") }), slip).status).toBe("BLOCK");
    // A change that also lowers a flow field (a lighter liquid) may bring the flow below the record.
    const mixed = { ...VENDOR_260, densityMax: m(700, "kg/m3", "USER"), flowAtRelievingPressure: m(15, "m3/h", "VENDOR") };
    expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") }), mixed).status).toBe("PASS");
    // At or above the record, the given flow is used as it is.
    expect(relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: m(19, "m3/h", "VENDOR") }).status).toBe("PASS");
  });

  it("only a value that is really below the record counts as lowering the flow (C5-1.2.1)", () => {
    // Each of these beside the 1.8 typed for 18: if it counted as lowering the flow, the slip would be credited and pass.
    const beside: Record<string, unknown>[] = [
      { densityMax: m(850, "kg/m3", "USER") }, // restated as on record
      { speed: m(2900, "rpm", "USER") }, // no speed on record
      { densityMax: { value: "700", unit: "kg/m3", source: "USER" } }, // not a number
      { densityMax: m(1, "barg", "USER") }, // another dimension
      { densityMax: m(1, "furlong", "USER") }, // no such unit
      { densityMax: undefined },
    ];
    for (const extra of beside) {
      const spec = { ...VENDOR_260, ...extra, flowAtRelievingPressure: m(1.8, "m3/h", "VENDOR") } as Change["newSpec"];
      expect(relief(plantWith(), spec), JSON.stringify(extra)).toMatchObject({ status: "NEEDS_DATA", staleFlow: true });
    }
  });

  it("a flow typed in a unit that cannot be read is refused as such, not replaced by the record", () => {
    const small = plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") });
    expect(() => relief(small, { ...VENDOR_260, flowAtRelievingPressure: m(1.8, "furlong", "VENDOR") })).toThrow(/furlong/);
  });

  it("the recorded flow is only a lower bound when the change raises the flow: never enough, but enough to refuse", () => {
    const up = [VENDOR_260, { impellerDiameter: m(260, "mm", "USER") }, { speed: m(3000, "rpm", "USER") }, { shutoffHead: m(110, "m", "VENDOR") }, { suctionPressureMax: m(3, "barg", "USER") }, { densityMax: m(851, "kg/m3", "USER") }];
    for (const spec of up) {
      expect(relief(plantWith(), spec), JSON.stringify(spec)).toMatchObject({ status: "NEEDS_DATA", staleFlow: true, note: expect.stringContaining("with this change in") });
      expect(relief(plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") }), spec).status).toBe("BLOCK");
    }
    for (const spec of [{ suctionPressureMax: m(1.5, "barg", "USER") }, { densityMax: m(800, "kg/m3", "USER") }, { impellerDiameter: m(239, "mm", "USER") }]) {
      expect(relief(plantWith(), spec), JSON.stringify(spec)).toMatchObject({ status: "PASS" });
      expect(relief(plantWith(), spec).note).toBeUndefined();
    }
    expect(relief(plantWith(), { ...VENDOR_260, flowAtRelievingPressure: m(18, "m3/h", "VENDOR") }).note).toBeUndefined();
  });

  it("a value that cannot be compared with the record counts as raising the flow", () => {
    const pump = plantWith()[0]!;
    const no = change({ impellerDiameter: m(239, "mm", "USER") });
    expect(raisesFlow(no, pump)).toBe(false);
    expect(raisesFlow(change({ speed: m(2900, "rpm", "USER") }), pump)).toBe(true); // no speed on record
    expect(raisesFlow(change({ impellerDiameter: undefined as never }), pump)).toBe(true);
    expect(raisesFlow(change({ impellerDiameter: { value: "239", unit: "mm", source: "USER" } as never }), pump)).toBe(true);
    expect(raisesFlow(change({ impellerDiameter: m(1, "barg", "USER") }), pump)).toBe(true); // another dimension
    expect(raisesFlow(change({ impellerDiameter: m(1, "furlong", "USER") }), pump)).toBe(true); // no such unit
  });

  it("counts a value within one part in 10^9 of a limit as at it, and nothing further", () => {
    const limit = q(10, "bar");
    expect(atOrAbove(q(10 * (1 - 5e-10), "bar"), limit)).toBe(true);
    expect(atOrAbove(q(10 * (1 - 5e-9), "bar"), limit)).toBe(false);
  });

  it("a bare or another pump's blocked outlet never counts", () => {
    expect(coversBlockedOutlet(["Blocked  Outlet :p-1"], "P-1")).toBe(true);
    expect(coversBlockedOutlet(["blocked outlet", "blocked outlet: P-10"], "P-1")).toBe(false);
  });
});

describe("C5 over more than one item", () => {
  it("the worst item decides, wherever it is in the list", () => {
    const plant = plantWith();
    plant.push({ tag: "V-1", kind: "vessel", design: { designPressure: m(10, "barg") } }, { tag: "V-2", kind: "vessel", design: {} });
    for (const order of [["E-1", "V-1", "V-2"], ["V-2", "V-1", "E-1"], ["V-1", "E-1", "V-2"]]) {
      plant[0]!.downstream = order;
      expect(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).status, order.join()).toBe("BLOCK"); // V-1 has no valve
    }
    plant[0]!.downstream = ["E-1", "V-2"];
    expect(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).status).toBe("NEEDS_DATA"); // V-2 has no design pressure
  });

  it("of two refusals it reports the first on record, with its limit; with no pressure it reports none", () => {
    const plant = plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") });
    plant.push({ tag: "V-1", kind: "vessel", design: { designPressure: m(9, "barg") }, reliefBasis: { psvTag: "PSV-2", scenariosCovered: [] } }, { tag: "PSV-2", kind: "psv", design: { setPressure: m(9.5, "barg") } });
    const limit = (order: string[]) => { plant[0]!.downstream = order; return C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).limitHit?.name; };
    expect([limit(["E-1", "V-1"]), limit(["V-1", "E-1"])]).toEqual(["PSV-1 rated capacity", "V-1 design pressure (PSV-2 set pressure)"]);
    expect(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).outputs["shutoffDischargePressure"]?.unit).toBe("barg");
    delete plant[0]!.design["densityMax"];
    expect(Object.keys(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).outputs)).toEqual([]);
  });

  it("lists the scenarios the valve was sized for, or that there are none", () => {
    const listed = (scenariosCovered: string[]) => {
      const plant = plantWith();
      plant[1]!.reliefBasis!.scenariosCovered = scenariosCovered;
      return C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).textInputs?.["E-1.reliefBasis.scenariosCovered"]?.value;
    };
    expect([listed([]), listed(["fire"]), listed(["fire", "blocked outlet: P-1"])]).toEqual(["none on record", "fire", "fire; blocked outlet: P-1"]);
  });

  it("nothing downstream on record is NEEDS_DATA, never a pass", () => {
    const plant = plantWith();
    plant[0]!.downstream = [];
    expect(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
    delete plant[0]!.downstream;
    expect(C5.run(change(VENDOR_260), plant, DEFAULT_CONFIG).status).toBe("NEEDS_DATA");
  });

  it("says the pressure is an estimate only when a refused result rests on one", () => {
    const plant = plantWith({ setPressure: m(10, "barg"), ratedCapacity: m(17, "m3/h") });
    const said = (spec: Change["newSpec"]) => C5.run(change(spec), plant, DEFAULT_CONFIG).notes.some((n) => n.includes("p_max is an estimate"));
    expect(said({ impellerDiameter: m(260, "mm", "USER") })).toBe(true);
    expect(said(VENDOR_260)).toBe(false);
    expect(said({ impellerDiameter: m(230, "mm", "USER") })).toBe(false);
  });
});
