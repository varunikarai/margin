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
    expect(input("g")).toMatchObject({ value: "9.81", unit: "m/s2", source: "CONSTANT" });
    // p_max = p_s + ρ g H0, with H0 the result shown and 1 bar = 1e5 Pa.
    const pMax = Number(input("suctionPressureMax").value) + (Number(input("densityMax").value) * Number(input("g").value) * result("shutoffHead")) / 1e5;
    expect(pMax).toBeCloseTo(result("shutoffDischargePressure"), 3);
    expect(m.citations.length).toBeGreaterThan(0);
  });

  it("gives every check on the 40 demo-plant changes a formula, every number a unit and a source, every text input a value (refused input has none)", () => {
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
          const at = `${e.id} ${c.checkId} ${v.name}`;
          if (v.unit === "") {
            // Not a number: a text field, a time, a scenario list. Source only where one is known.
            expect(v.value.trim(), at).not.toBe("");
            if (v.source !== undefined) expect(v.source, at).toMatch(/^(VENDOR|DATASHEET|ESTIMATE|USER|CONSTANT)$/);
            continue;
          }
          expect(v.source, at).toMatch(/^(VENDOR|DATASHEET|ESTIMATE|USER|CONSTANT)$/);
          expect(Number.isFinite(Number(v.value)), at).toBe(true);
        }
        // Only g is a constant; nothing a person typed is labelled one.
        for (const v of c.maths.inputs) if (v.source === "CONSTANT") expect(v.name, `${e.id} ${c.checkId}`).toBe("g");
      }
    }
  });

  // Review finding F4: MOC-5 said "4 days overdue" in the line and "daysLeft -3 d" in the results.
  it("shows the same day count in C4's results as in its line, for MOC-5 (E-101 bypass ended 2026-12-01)", () => {
    const a = checkRaw("MOC-5", demo("change-5"), plant, new Date("2026-12-05T00:00:00Z"));
    const c4 = a.checks.find((c) => c.checkId === "C4")!;
    expect(c4.status).toBe("BLOCK");
    expect(c4.arithmetic.join(" ")).toContain("4 days overdue");
    expect(c4.maths.results).toEqual([{ name: "daysOverdue", value: "4", unit: "d" }]);
  });

  // Review finding F5: the drawer promises enough to redo each check by hand.
  it("lists C4's expiry and evaluation time, so the day count can be redone (F5)", () => {
    const a = checkRaw("MOC-5", demo("change-5"), plant, new Date("2026-12-05T00:00:00Z"));
    const inputs = a.checks.find((c) => c.checkId === "C4")!.maths.inputs;
    expect(inputs).toEqual([
      // No site offset set: the date ends at UTC+14:00 (C4-1.2.0).
      { name: "expiry", value: "2026-12-01", unit: "", source: "USER", ref: "read as 2026-12-01T09:59:59.999Z" },
      { name: "now", value: "2026-12-05T00:00:00.000Z", unit: "", ref: "evaluation time" },
    ]);
  });

  it("lists the old value C1 compares the new one with, for MOC-1 (P-101 240 mm to 260 mm) (F5)", () => {
    const a = checkRaw("MOC-1", demo("change-1"), plant, new Date("2026-12-05T00:00:00Z"));
    const c1 = a.checks.find((c) => c.checkId === "C1")!;
    const input = (name: string) => c1.maths.inputs.find((v) => v.name === name);
    expect(input("impellerDiameter")).toMatchObject({ value: "240", unit: "mm" });
    expect(input("impellerDiameter.new")).toMatchObject({ value: "260", unit: "mm", source: "USER" });
    expect(c1.arithmetic.join(" ")).toContain("240 mm → 260 mm");
  });

  it("lists C1's text fields old and new, for the new-supplier impeller (F5)", () => {
    const a = checkRaw("MOC-3", demo("change-3"), plant, new Date("2026-12-05T00:00:00Z"));
    const inputs = a.checks.find((c) => c.checkId === "C1")!.maths.inputs;
    expect(inputs.find((v) => v.name === "supplier.new")).toMatchObject({ value: "Acme Pumps", unit: "" });
  });

  it("lists the relief scenarios behind C5's 'relief basis invalidated', for MOC-1 (F5)", () => {
    const a = checkRaw("MOC-1", demo("change-1"), plant, new Date("2026-12-05T00:00:00Z"));
    const c5 = a.checks.find((c) => c.checkId === "C5")!;
    expect(c5.arithmetic.join(" ")).toContain("relief basis invalidated");
    const input = (name: string) => c5.maths.inputs.find((v) => v.name === name);
    expect(input("E-101.designPressure")).toMatchObject({ value: "10", unit: "barg" });
    expect(input("PSV-101.setPressure")).toMatchObject({ value: "10", unit: "barg" });
    expect(input("E-101.reliefBasis.scenariosCovered")).toMatchObject({ value: "fire; tube rupture", unit: "", ref: "relief basis of PSV-101" });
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
