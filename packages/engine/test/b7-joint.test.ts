import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type Change,
  type EngineConfig,
  type Equipment,
  C2,
  JOINT_VERSION,
  evaluate,
  evaluateJoint,
  pressurePath,
  sameValue,
} from "../src/index.ts";

interface Vector {
  id: string;
  description: string;
  config: EngineConfig;
  plant: Equipment[];
  change: Change;
  openChanges: Change[];
  expected: {
    status: string;
    contributing: string[];
    conflicts: number;
    runs: {
      assetTag: string;
      checkId: string;
      status: string;
      alone: Record<string, string>;
      outputs: Record<string, { value: number; unit: string }>;
    }[];
  };
}

const file = fileURLToPath(new URL("../../../test-vectors/b7-joint.json", import.meta.url));
const doc = JSON.parse(readFileSync(file, "utf8")) as {
  formulaVersion: string;
  tolerance: { relative: number };
  vectors: Vector[];
};
const byId = (id: string) => doc.vectors.find((v) => v.id === id)!;

describe("B7 shared test vectors", () => {
  it("targets the current joint version", () => {
    expect(doc.formulaVersion).toBe(JOINT_VERSION);
  });

  for (const v of doc.vectors) {
    it(`${v.id}: ${v.description}`, () => {
      const j = evaluateJoint(v.change, v.openChanges, v.plant, v.config);
      expect(j.status).toBe(v.expected.status);
      expect(j.contributing).toEqual(v.expected.contributing);
      expect(j.conflicts).toHaveLength(v.expected.conflicts);
      expect(j.runs.map((r) => [r.assetTag, r.result.checkId])).toEqual(v.expected.runs.map((r) => [r.assetTag, r.checkId]));
      v.expected.runs.forEach((want, i) => {
        const got = j.runs[i]!;
        expect(got.result.status, `${want.checkId} on ${want.assetTag}`).toBe(want.status);
        expect(got.alone).toEqual(want.alone);
        for (const [key, o] of Object.entries(want.outputs)) {
          const out = got.result.outputs[key];
          expect(out, key).toBeDefined();
          expect(out!.unit).toBe(o.unit);
          expect(Math.abs(out!.value - o.value) / Math.abs(o.value)).toBeLessThan(doc.tolerance.relative);
        }
      });
      expect(j.arithmetic.length).toBeGreaterThan(0);
    });
  }
});

describe("B7 joint evaluation", () => {
  const v1 = byId("j-001");

  it("leaves each change's own verdict unchanged: C2 sends each to review and C5 passes it, so each can be approved", () => {
    for (const c of v1.openChanges.concat(v1.change)) {
      const v = evaluate(c, v1.plant, v1.config);
      // C1 sends a changed spec to MOC review (NEEDS_MOC), which Approve allows.
      expect(v.status).toBe("NEEDS_MOC");
      expect(v.results.find((r) => r.checkId === "C2")!.status).toBe("NEEDS_MOC"); // within 10% of the limit (C2-1.4.0)
      expect(v.results.find((r) => r.checkId === "C5")!.status).toBe("PASS");
    }
  });

  it("shows the joint arithmetic: contributing changes, alone vs together, and p_max over the limit", () => {
    const j = evaluateJoint(v1.change, v1.openChanges, v1.plant, v1.config);
    const c2 = j.runs.find((r) => r.result.checkId === "C2")!;
    expect(c2.changeIds).toEqual(["MOC-201", "MOC-202"]);
    expect(c2.result.arithmetic[0]).toBe("Combined state of P-101: MOC-201 + MOC-202.");
    expect(c2.result.arithmetic[1]).toBe("Alone: MOC-201 NEEDS_MOC, MOC-202 NEEDS_MOC. Together: BLOCK.");
    expect(c2.result.arithmetic.some((l) => l.includes("p_max = 1.9000 barg + 8.2551 bar = 10.1551 barg"))).toBe(true);
    expect(c2.result.limitHit?.name).toBe("E-101 design pressure");
    expect(j.arithmetic).toContain("C2 on P-101: MOC-201 NEEDS_MOC, MOC-202 NEEDS_MOC alone, BLOCK together.");
    expect(j.arithmetic[0]).toContain("MOC-201 (temporary: suctionPressureMax 1.9 barg)");
  });

  it("keeps the inner check's own formula version", () => {
    const j = evaluateJoint(v1.change, v1.openChanges, v1.plant, v1.config);
    expect(j.runs.find((r) => r.result.checkId === "C2")!.result.formulaVersion).toBe(C2.version);
    expect(j.formulaVersion).toBe(JOINT_VERSION);
  });

  it("does not depend on which change is the candidate", () => {
    const a = evaluateJoint(v1.change, v1.openChanges, v1.plant, v1.config);
    const b = evaluateJoint(v1.openChanges[0]!, [v1.change], v1.plant, v1.config);
    expect(b.status).toBe(a.status);
    expect(b.runs.map((r) => [r.result.checkId, r.result.status, r.result.outputs])).toEqual(
      a.runs.map((r) => [r.result.checkId, r.result.status, r.result.outputs]),
    );
  });

  it("does not depend on the order of the open changes", () => {
    const v4 = byId("j-004");
    const extra: Change = { ...v1.change, id: "MOC-300" };
    const a = evaluateJoint(v4.change, [...v4.openChanges, extra], v4.plant, v4.config);
    const b = evaluateJoint(v4.change, [extra, ...v4.openChanges].reverse(), v4.plant, v4.config);
    expect(b).toEqual(a);
  });

  it("names the conflicting field and both values", () => {
    const v3 = byId("j-003");
    const j = evaluateJoint(v3.change, v3.openChanges, v3.plant, v3.config);
    expect(j.conflicts[0]).toBe("P-101.impellerDiameter: MOC-202 sets 245 mm, MOC-203 sets 250 mm; one item cannot have both");
  });

  it("shows the derate it applied to the downstream item", () => {
    const v4 = byId("j-004");
    const j = evaluateJoint(v4.change, v4.openChanges, v4.plant, v4.config);
    const c2 = j.runs.find((r) => r.result.checkId === "C2")!;
    expect(c2.result.arithmetic[0]).toBe("Combined state of P-101: MOC-201, with E-101.designPressure = 9.8 barg (MOC-204).");
  });

  it("lays a derate on a pump's casing over the record when another pump feeds it (pumps in series)", () => {
    const plant = structuredClone(v1.plant);
    const booster: Equipment = {
      tag: "P-103",
      kind: "pump",
      design: { designPressure: { value: 12, unit: "barg", source: "DATASHEET" } },
    };
    plant.find((e) => e.tag === "P-101")!.downstream = ["E-101", "P-103"];
    plant.push(booster);
    const derate: Change = {
      id: "MOC-210",
      assetTag: "P-103",
      type: "temporary",
      oldSpec: {},
      newSpec: { designPressure: { value: 9.5, unit: "barg", source: "USER" } },
    };
    const suction = v1.openChanges[0]!;
    expect(evaluate(suction, plant, v1.config).results.find((r) => r.checkId === "C2")!.status).toBe("NEEDS_MOC");
    const j = evaluateJoint(derate, [suction], plant, v1.config);
    const c2 = j.runs.find((r) => r.result.checkId === "C2")!;
    expect(c2.result.status).toBe("BLOCK");
    expect(c2.result.limitHit?.name).toBe("P-103 design pressure");
    expect(c2.result.arithmetic[0]).toBe("Combined state of P-101: MOC-201, with P-103.designPressure = 9.5 barg (MOC-210).");
  });

  it("never lays an asset's own changes over its own record, so C2 still scales from the reference impeller", () => {
    const j = evaluateJoint(v1.change, v1.openChanges, v1.plant, v1.config);
    const c2 = j.runs.find((r) => r.result.checkId === "C2")!;
    expect(c2.result.inputs["impellerDiameter"]?.value).toBe(240);
    expect(c2.result.inputs["impellerDiameter.new"]?.value).toBe(245);
  });

  it("finds the path from any item on it, a relief valve included", () => {
    expect(pressurePath("X-1", byId("j-001").plant)).toEqual(["X-1"]);
    expect(pressurePath("E-101", byId("j-001").plant)).toEqual(["E-101", "P-101", "PSV-101"]);
    expect(pressurePath("PSV-101", byId("j-001").plant)).toEqual(["E-101", "P-101", "PSV-101"]);
    expect(pressurePath("V-102", byId("j-001").plant)).toEqual(["P-102", "V-102"]);
  });

  it("refuses a clock with no UTC offset", () => {
    expect(() => evaluateJoint(v1.change, v1.openChanges, v1.plant, { ...v1.config, now: "2026-12-11T10:00:00" })).toThrow(/UTC offset/);
  });

  it("compares JSON values strictly", () => {
    expect(sameValue({ value: 1, unit: "barg" }, { unit: "barg", value: 1 })).toBe(true);
    expect(sameValue({ value: 1, unit: "barg" }, { value: 1, unit: "bar" })).toBe(false);
    expect(sameValue([1, 2], [1, 2])).toBe(true);
    expect(sameValue([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(sameValue(1, "1")).toBe(false);
    expect(sameValue(null, {})).toBe(false);
  });
});

describe("what another item's approved change sets is laid over the plant (J-1.2.0)", () => {
  const base = byId("j-001");
  // E-101's relief valve listed for a blocked outlet from P-101, so a larger P-101 impeller alone is relieved.
  const plant = (): Equipment[] =>
    structuredClone(base.plant).map((e) =>
      e.tag === "E-101" ? { ...e, reliefBasis: { psvTag: "PSV-101", scenariosCovered: ["fire", "blocked outlet: P-101"] } } : e,
    );
  const pump: Change = {
    id: "MOC-8",
    assetTag: "P-101",
    type: "permanent",
    oldSpec: {},
    newSpec: {
      impellerDiameter: { value: 260, unit: "mm", source: "USER" },
      shutoffHead: { value: 111.5, unit: "m", source: "VENDOR", ref: "vendor curve, 260 mm" },
      flowAtRelievingPressure: { value: 25, unit: "m3/h", source: "VENDOR", ref: "vendor curve, 260 mm" },
    },
  };
  const relief = (basis: unknown): Change => ({ id: "MOC-4", assetTag: "E-101", type: "permanent", oldSpec: {}, newSpec: { reliefBasis: basis } });
  const c2On = (v: ReturnType<typeof evaluateJoint>) => v.runs.find((r) => r.assetTag === "P-101" && r.result.checkId === "C2")!;

  it("credits the relief valve when nothing else changes it", () => {
    expect(evaluate(pump, plant(), base.config).status).toBe("NEEDS_MOC");
  });

  it("does not credit a relief basis an approved change rewrote without the blocked outlet", () => {
    const v = evaluateJoint(pump, [relief({ psvTag: "PSV-101", scenariosCovered: ["fire"] })], plant(), base.config);
    expect(c2On(v).result.status).toBe("BLOCK");
    expect(c2On(v).result.arithmetic.join(" ")).toContain("E-101.reliefBasis");
  });

  it("does not credit a relief basis an approved change removed", () => {
    const v = evaluateJoint(pump, [relief(null)], plant(), base.config);
    expect(c2On(v).result.status).toBe("BLOCK");
  });

  it("lays over another item's routing and yes/no facts, and says so", () => {
    const facts: Change = { id: "MOC-4", assetTag: "E-101", type: "permanent", oldSpec: {}, newSpec: { canBeBlockedIn: false, downstream: ["V-1", "V-2"], material: "SS316" } };
    const line = c2On(evaluateJoint(pump, [facts], plant(), base.config)).result.arithmetic[0];
    expect(line).toContain("E-101.canBeBlockedIn = false (MOC-4)");
    expect(line).toContain("E-101.downstream = V-1, V-2 (MOC-4)");
    expect(line).not.toContain("material"); // free text no check reads
  });

  it("refuses a relief basis that is not one, as input", () => {
    expect(() => evaluateJoint(pump, [relief("PSV-101")], plant(), base.config)).toThrow(/reliefBasis/);
  });
});

describe("a flow at relieving pressure holds for the change that gives it (J-1.3.0)", () => {
  const v = byId("j-013");
  const others = v.openChanges as Change[];
  const c2 = (candidate: Change, open: Change[]) =>
    evaluateJoint(candidate, open, v.plant, v.config).runs.find((r) => r.result.checkId === "C2")!.result;

  it("says which flow it did not take, and why", () => {
    const r = c2(v.change, others);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.arithmetic[0]).toContain("P-101.flowAtRelievingPressure 22 m3/h");
    expect(r.arithmetic[0]).toContain("read as a lower bound (given without MOC-201)");
  });

  it("takes it when every change that raises the flow gives that same flow", () => {
    const flow = v.change.newSpec["flowAtRelievingPressure"]!;
    expect(c2(v.change, others.map((c) => ({ ...c, newSpec: { ...c.newSpec, flowAtRelievingPressure: flow } }))).status).toBe("NEEDS_MOC");
  });

  it("still refuses a valve the lower bound already exceeds", () => {
    const more = { ...v.change, newSpec: { ...v.change.newSpec, flowAtRelievingPressure: { value: 31, unit: "m3/h", source: "VENDOR" as const } } };
    expect(c2(more, others).status).toBe("BLOCK");
  });

  it("takes it when the other change does not raise the flow", () => {
    const lower: Change = { id: "MOC-203", assetTag: "P-101", type: "permanent", oldSpec: {}, newSpec: { densityMax: { value: 840, unit: "kg/m3", source: "USER" } } };
    const higher = { ...v.change, newSpec: { ...v.change.newSpec, shutoffHead: { value: 105, unit: "m", source: "VENDOR" as const } } };
    expect(c2(higher, [lower]).status).toBe("NEEDS_MOC");
  });
});
