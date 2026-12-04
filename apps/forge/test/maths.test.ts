import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { NO_MATHS, sig6 } from "../backend/core/maths.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { inputProblem } from "../backend/core/verdict.ts";

const plant = loadPlant();
const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const changes = JSON.parse(readFileSync(new URL("../../../demo-plant/changes.json", import.meta.url), "utf8")) as {
  now: string;
  changes: { id: string; summary: string; change: Record<string, unknown> }[];
};

describe("show the maths", () => {
  it("lets a reviewer redo C2 for the P-101 260 mm impeller from the inputs and results shown", () => {
    const a = checkRaw("MOC-1", demo("change-1"), plant, new Date("2026-12-05T00:00:00Z"));
    const c2 = a.checks.find((c) => c.checkId === "C2")!;
    const m = c2.maths;
    expect(m.formula).toMatch(/^p_max = p_s,max \+ rho_max \* g \* H0/);
    const input = (name: string) => m.inputs.find((v) => v.name === name)!;
    const result = (name: string) => Number(m.results.find((v) => v.name === name)!.value);
    expect(input("impellerDiameter.new")).toMatchObject({ value: "260", unit: "mm", source: "USER" });
    expect(input("suctionPressureMax").unit).toBe("barg");
    expect(input("densityMax").unit).toBe("kg/m3");
    expect(input("g")).toMatchObject({ value: "9.81", unit: "m/s2" });
    // p_max = p_s + ρ g H0, with H0 the result shown and 1 bar = 1e5 Pa.
    const pMax = Number(input("suctionPressureMax").value) + (Number(input("densityMax").value) * Number(input("g").value) * result("shutoffHead")) / 1e5;
    expect(pMax).toBeCloseTo(result("shutoffDischargePressure"), 3);
    expect(m.citations.length).toBeGreaterThan(0);
  });

  it("gives every check on the 40 demo-plant changes a formula, and every input a unit and a source (refused input has none)", () => {
    for (const e of changes.changes) {
      const a = checkRaw(e.id, { ...e.change, summary: e.summary }, plant, new Date(changes.now));
      for (const c of a.checks) {
        if (c.checkId === "INPUT") {
          expect(c.maths).toEqual(NO_MATHS);
          continue;
        }
        expect(c.maths.formula, `${e.id} ${c.checkId}`).not.toBe("");
        expect(c.formulaVersion, `${e.id} ${c.checkId}`).toMatch(new RegExp(`^${c.checkId}-`));
        for (const v of c.maths.inputs) {
          expect(v.source, `${e.id} ${c.checkId} ${v.name}`).toMatch(/^(VENDOR|DATASHEET|ESTIMATE|USER)$/);
          expect(v.unit, `${e.id} ${c.checkId} ${v.name}`).not.toBe("");
          expect(Number.isFinite(Number(v.value)), `${e.id} ${c.checkId} ${v.name}`).toBe(true);
        }
      }
    }
  });

  it("shows inputs exactly as recorded and results to six significant figures", () => {
    expect(sig6(14.126399999999999)).toBe("14.1264");
    expect(sig6(0.1 + 0.2)).toBe("0.3");
    expect(sig6(36.8)).toBe("36.8");
    expect(sig6(4.42e-10)).toBe("4.42e-10");
    expect(sig6(1234567)).toBe("1234570");
  });

  it("has no maths for an unusable input", () => {
    expect(inputProblem("X", "P-101", new Error("bad")).checks[0]!.maths).toEqual(NO_MATHS);
  });
});
