/**
 * The weakest-link plant map's path builder, on the real engine and the demo
 * plant: every node's colour is the engine's decision, every number is one
 * "show the maths" shows, and there is no map where there is no path.
 */
import type { Equipment } from "@margin/engine";
import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { type PlantMap, plantMap } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import { gauge } from "../src/frontend/gauge.ts";

const plant = loadPlant();
const NOW = new Date("2026-12-11T00:00:00Z");
const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const run = (raw: unknown, p: Equipment[] = plant) => {
  const a = checkRaw("MOC-13", raw, p, NOW);
  return { a, map: plantMap(a, p) };
};
const node = (m: PlantMap, tag: string) => m.nodes.find((n) => n.tag === tag)!;

describe("P-101 260 mm (BLOCK): the red path to E-101", () => {
  const { a, map } = run(demo("change-1"));

  it("draws P-101 → E-101 → PSV-101, every node and edge on the failing chain", () => {
    expect(a.status).toBe("BLOCK");
    expect(map).not.toBeNull();
    const m = map!;
    expect(m.checkId).toBe("C2");
    expect(m.nodes.map((n) => [n.tag, n.kind, n.column])).toEqual([
      ["P-101", "pump", 0],
      ["E-101", "exchanger", 1],
      ["PSV-101", "psv", 2],
    ]);
    expect(m.nodes.map((n) => [n.tone, n.failing, n.word])).toEqual([
      ["BLOCK", true, "BLOCK"],
      ["BLOCK", true, "EXCEEDED"],
      ["BLOCK", true, "BASIS INVALID"],
    ]);
    expect(m.edges).toEqual([
      { from: "P-101", to: "E-101", kind: "flow", failing: true },
      { from: "E-101", to: "PSV-101", kind: "relief", failing: true },
    ]);
  });

  it("says it in one plain line, with the numbers the gauge shows", () => {
    const m = map!;
    expect(m.line).toBe(
      "P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg. PSV-101's relief basis does not list a blocked outlet from P-101.",
    );
    const g = gauge(a.limits[0]!);
    expect(g.reading).toContain("10.80 barg of 10.00 barg");
    expect(node(m, "P-101").lines).toEqual(["impeller 260 mm", "shutoff 10.80 barg (estimate)"]);
    expect(node(m, "E-101").lines).toEqual(["design 10.00 barg"]);
    expect(node(m, "PSV-101").lines).toEqual(["set 10.00 barg"]);
  });

  it("shows on a node exactly the inputs and sources show the maths lists", () => {
    const m = map!;
    const c2 = a.checks.find((c) => c.checkId === "C2")!.maths;
    const c5 = a.checks.find((c) => c.checkId === "C5")!.maths;
    expect(node(m, "E-101").inputs).toEqual([c2.inputs.find((v) => v.name === "E-101.designPressure")]);
    expect(node(m, "E-101").inputs[0]).toMatchObject({ value: "10", unit: "barg", source: "DATASHEET" });
    const pump = node(m, "P-101").inputs.map((v) => v.name);
    expect(pump).toContain("impellerDiameter.new");
    expect(pump).toContain("shutoffDischargePressure");
    expect(pump).not.toContain("E-101.designPressure");
    for (const v of node(m, "P-101").inputs) expect([...c2.inputs, ...c2.results]).toContainEqual(v);
    expect(node(m, "PSV-101").from).toBe("C5");
    for (const v of node(m, "PSV-101").inputs) expect(c5.inputs).toContainEqual(v);
    expect(node(m, "PSV-101").inputs.map((v) => v.name)).toEqual(["PSV-101.setPressure", "E-101.reliefBasis.scenariosCovered"]);
  });
});

describe("P-102 260 mm (PASS on C2): all clear", () => {
  const { a, map } = run(demo("change-2"));

  it("draws E-102 green and PSV-102 neutral, nothing on a failing chain", () => {
    expect(a.checks.find((c) => c.checkId === "C2")!.status).toBe("PASS");
    const m = map!;
    expect(m.nodes.map((n) => [n.tag, n.tone, n.failing, n.word ?? null])).toEqual([
      ["P-102", "PASS", false, "PASS"],
      ["E-102", "PASS", false, "WITHIN"],
      ["PSV-102", "NEUTRAL", false, null],
    ]);
    expect(m.edges.every((e) => !e.failing)).toBe(true);
    expect(m.line).toBe("P-102 at shutoff can reach 10.80 barg (estimate); E-102 is rated 16.00 barg.");
  });

  it("labels a relief valve no check read as from the register", () => {
    const psv = node(map!, "PSV-102");
    expect(psv.from).toBe("register");
    expect(psv.lines).toEqual(["set 16.00 barg (register)"]);
    expect(psv.inputs).toEqual([
      expect.objectContaining({ name: "PSV-102.setPressure", value: "16", unit: "barg", source: "DATASHEET", ref: expect.stringMatching(/from the register/) }),
    ]);
  });
});

describe("NEEDS_DATA shows its state", () => {
  it("P-101 245 mm: E-101 not confirmed on an estimate", () => {
    const { a, map } = run(demo("change-6"));
    expect(a.status).toBe("NEEDS_DATA");
    const m = map!;
    expect([node(m, "P-101").tone, node(m, "P-101").word]).toEqual(["NEEDS_DATA", "NEEDS_DATA"]);
    expect([node(m, "E-101").tone, node(m, "E-101").word, node(m, "E-101").failing]).toEqual(["NEEDS_DATA", "NOT CONFIRMED", false]);
    expect(node(m, "PSV-101").tone).toBe("NEUTRAL");
    expect(m.line).toBe("P-101 at shutoff can reach 9.76 barg (estimate); E-101 is rated 10.00 barg, too close to confirm on an estimate.");
  });

  it("over the limit with the valve's flow not given: the sentence names the valve, not an estimate", () => {
    const { a, map } = run({ assetTag: "P-601", type: "permanent", newSpec: { densityMax: { value: 2000, unit: "kg/m3" } } });
    expect(a.status).toBe("NEEDS_DATA");
    expect(node(map!, "V-601").word).toBe("NOT CONFIRMED");
    expect(map!.line).toBe("P-601 at shutoff can reach 8.05 barg; V-601 is rated 8.00 barg, and PSV-601 is not confirmed to carry the flow with this change in.");
  });

  it("over the limit on an estimate, with a valve sized for it: the pressure is what is missing", () => {
    // P-101's valve, given the basis and the capacity this case needs.
    const p = plant.map((e) => {
      if (e.tag === "E-101") return { ...e, reliefBasis: { ...e.reliefBasis!, scenariosCovered: ["blocked outlet: P-101"] } };
      if (e.tag === "PSV-101") return { ...e, design: { ...e.design, ratedCapacity: { value: 500, unit: "m3/h", source: "VENDOR" as const } } };
      return e;
    });
    const newSpec = { impellerDiameter: { value: 260, unit: "mm" }, flowAtRelievingPressure: { value: 120, unit: "m3/h", source: "VENDOR", ref: "vendor curve" } };
    const { a, map } = run({ assetTag: "P-101", type: "permanent", newSpec }, p);
    expect(a.status).toBe("NEEDS_DATA");
    expect(map!.line).toBe("P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg, and PSV-101 covers that only once the shutoff pressure is confirmed.");
  });

  it("an item with no design pressure on record reads NO DATA, never green", () => {
    const p = plant.map((e) => (e.tag === "P-102" ? { ...e, downstream: ["E-102", "E-999"] } : e));
    const { map } = run(demo("change-2"), p);
    const m = map!;
    expect([node(m, "E-999").tone, node(m, "E-999").word, node(m, "E-999").kind]).toEqual(["NEEDS_DATA", "NO DATA", "unknown"]);
    expect(node(m, "E-999").lines).toEqual(["not in the register"]);
    expect(node(m, "E-102").tone).toBe("PASS");
    expect(m.line).toBe("P-102 at shutoff can reach 10.80 barg (estimate); E-999 has no design pressure on record, so it cannot be confirmed.");
  });

  it("a pump with data missing: the pump says so and nothing downstream is coloured", () => {
    const p = plant.map((e) => {
      if (e.tag !== "P-101") return e;
      const { suctionPressureMax: _gone, ...design } = e.design;
      return { ...e, design };
    });
    const { a, map } = run(demo("change-1"), p);
    expect(a.status).toBe("NEEDS_DATA");
    const m = map!;
    expect([node(m, "P-101").tone, node(m, "P-101").lines]).toEqual(["NEEDS_DATA", ["shutoff pressure unknown"]]);
    expect([node(m, "E-101").tone, node(m, "E-101").lines]).toEqual(["NEUTRAL", ["not compared"]]);
    expect(m.line).toMatch(/^Cannot evaluate P-101: missing P-101\.suctionPressureMax/);
  });
});

describe("a line closed in full of liquid (C6)", () => {
  it("L-101 with isolation valves: one red node, the pressure reached against design", () => {
    const { a, map } = run(demo("change-7"));
    const m = map!;
    expect(m.checkId).toBe("C6");
    expect(m.nodes).toHaveLength(1);
    expect(m.nodes[0]).toMatchObject({ tag: "L-101", kind: "line", tone: "BLOCK", failing: true, word: "EXCEEDED" });
    expect(m.nodes[0]!.lines).toEqual(["design 10.00 barg", "closed in, warmed: 36.82 barg"]);
    const c6 = a.checks.find((c) => c.checkId === "C6")!.maths;
    expect(m.nodes[0]!.inputs).toEqual([...c6.inputs, ...c6.results]);
    expect(m.line).toBe("L-101 closed in full of liquid and warmed can reach 36.82 barg; it is rated 10.00 barg.");
  });
});

describe("no path, no map", () => {
  it("is null for a temporary-change clock on E-101", () => {
    expect(run(demo("change-5")).map).toBeNull();
  });

  it("is null for a pump with nothing downstream on record", () => {
    const p = plant.map((e) => (e.tag === "P-101" ? { ...e, downstream: [] } : e));
    expect(run(demo("change-1"), p).map).toBeNull();
  });

  it("is null for a change that cannot be read", () => {
    expect(run({ assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: "big", unit: "mm" } } }).map).toBeNull();
  });

  it("is null for a tag that is not in the register", () => {
    expect(run({ assetTag: "P-999", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm" } } }).map).toBeNull();
  });
});
