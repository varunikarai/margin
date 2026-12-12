import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { buildChange, equipmentOptions } from "../backend/core/proposal.ts";
import { checkRaw } from "../backend/core/run.ts";
import { assess, nextStep, refusalLead } from "../backend/core/verdict.ts";
import { magnitudeWarning, numberWarning } from "../src/frontend/magnitude.ts";

const now = new Date("2026-12-04T00:00:00Z");
const p101 = () => equipmentOptions(loadPlant()).find((e) => e.tag === "P-101")!;

describe("why the form warns: a density typo takes the headline change from C2 BLOCK to C2 PASS", () => {
  const run = (density: number) =>
    assess(
      parseChange("X", {
        assetTag: "P-101",
        type: "permanent",
        oldSpec: { impellerDiameter: { value: 240, unit: "mm", source: "VENDOR" } },
        newSpec: {
          impellerDiameter: { value: 260, unit: "mm", source: "USER" },
          densityMax: { value: density, unit: "kg/m3", source: "USER" },
        },
      }),
      loadPlant(),
      now,
    );

  it("850 kg/m3 (the record) blocks; 0.85 kg/m3 (a specific gravity typed) passes C2, and only the engine's ten-times guard refuses it", () => {
    expect(run(850).status).toBe("BLOCK");
    const typo = run(0.85);
    expect(typo.status).toBe("NEEDS_DATA");
    expect(typo.allowed).toBe(false);
    expect(typo.checks.filter((c) => c.status === "NEEDS_DATA").map((c) => c.checkId)).toEqual(["UNITS"]);
    expect(refusalLead(typo)).toMatch(/^Refused by Margin: P-101's change sets a value ten times or more off the plant record/);
    expect(nextStep(typo)).toContain("correct the plant register first");
    const c2 = typo.limits.find((l) => l.checkId === "C2")!;
    expect(c2.value).toBeCloseTo(1.5093, 3);
    expect(c2.exceeded).toBe(false);
  });
});

describe("why the form warns on gauge pressures: E-101's design pressure typed in psi passes C3", () => {
  it("10 → 145 barg passes C3; the ten-times guard is what names the unit", () => {
    const a = assess(
      parseChange("X", {
        assetTag: "E-101",
        type: "permanent",
        oldSpec: {},
        newSpec: { designPressure: { value: 145, unit: "barg", source: "USER" } },
      }),
      loadPlant(),
      now,
    );
    // C6-1.3.0 covers an exchanger shell, and E-101's record does not say
    // whether the shell can be closed in, so C6 asks for that.
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.checks.find((c) => c.checkId === "C3")?.status).toBe("PASS");
    expect(a.checks.find((c) => c.checkId === "C6")?.status).toBe("NEEDS_DATA");
    expect(a.checks.find((c) => c.checkId === "UNITS")?.arithmetic).toEqual(["E-101.designPressure: 10 barg on record → 145 barg, about 13 times larger → check the unit"]);
  });
});

describe("magnitudeWarning", () => {
  it("reads the design value the form already shows for P-101", () => {
    expect(p101().current.densityMaxKgM3).toBe("850 kg/m3");
    expect(p101().current.impellerDiameterMm).toBe("240 mm");
  });

  it("names a specific gravity typed into the kg/m3 field", () => {
    const w = magnitudeWarning("densityMaxKgM3", "0.85", p101().current.densityMaxKgM3);
    expect(w).toContain("Check the unit");
    expect(w).toContain("about 850 kg/m3");
  });

  it("flags a value ten times or more off either way", () => {
    expect(magnitudeWarning("impellerDiameterMm", "0.26", "240 mm")).toContain("a tenth or less of");
    expect(magnitudeWarning("shutoffHeadM", "950", "95 m")).toContain("ten times or more above");
    expect(magnitudeWarning("speedRpm", "29.5", "2950 rpm")).toContain("a tenth or less of");
  });

  it("stays quiet on plausible values, blanks and missing design values", () => {
    expect(magnitudeWarning("densityMaxKgM3", "500", "850 kg/m3")).toBeNull();
    expect(magnitudeWarning("impellerDiameterMm", "260", "240 mm")).toBeNull();
    expect(magnitudeWarning("densityMaxKgM3", "", "850 kg/m3")).toBeNull();
    expect(magnitudeWarning("densityMaxKgM3", "0.85", undefined)).toBeNull();
    expect(magnitudeWarning("densityMaxKgM3", "-1", "850 kg/m3")).toContain("not a possible density"); // named by the sign rule, not the unit rule
  });

  it("never flags a gauge pressure or °C for being small where lower is the safe way, since a right value can sit near zero", () => {
    expect(magnitudeWarning("maxTemperatureC", "2", "30 °C")).toBeNull();
    expect(magnitudeWarning("designPressureBarg", "0.5", "10 barg")).toBeNull();
    expect(magnitudeWarning("maxTemperatureC", "300", "30 °C")).toBeNull();
  });

  it("flags a gauge pressure ten times above the record as likely psi", () => {
    const w = magnitudeWarning("designPressureBarg", "145", "10 barg");
    expect(w).toContain("Check the unit");
    expect(w).toContain("145 psig is about 10.0 barg");
    expect(magnitudeWarning("setPressureBarg", "100", "10 barg")).toContain("psi");
    expect(magnitudeWarning("designPressureBarg", "99", "10 barg")).toBeNull();
    expect(magnitudeWarning("designPressureBarg", "16", "10 barg")).toBeNull();
    // A record below 1 barg makes ten times too easy to reach with a real value.
    expect(magnitudeWarning("operatingPressureMaxBarg", "5", "0.3 barg")).toBeNull();
  });

  it("flags a suction or closed-in pressure a tenth or less of the record as likely MPa, where lower lowers the computed pressure", () => {
    // P-101 at 260 mm with its vendor head: suction 1.5 barg gives BLOCK, 0.15 gives an allowed NEEDS_MOC.
    const w = magnitudeWarning("suctionPressureMaxBarg", "0.15", "1.5 barg");
    expect(w).toContain("a tenth or less of the design value (1.5 barg)");
    expect(w).toContain("0.15 MPa is about 1.5 barg");
    expect(magnitudeWarning("blockedInPressureBarg", "0.3", "3 barg")).toContain("0.3 MPa is about 3.0 barg");
    expect(magnitudeWarning("suctionPressureMaxBarg", "0.2", "1.5 barg")).toBeNull();
    // Below 1 barg on record, a real value can be ten times lower.
    expect(magnitudeWarning("suctionPressureMaxBarg", "0.05", "0.6 barg")).toBeNull();
  });

  it("names a value the check cannot read as a number, on every field, before it is saved", () => {
    expect(magnitudeWarning("impellerDiameterMm", "9,5", "240 mm")).toBe(
      "Not a number the check can read: write it with a decimal point and no thousands separator (9.5).",
    );
    expect(magnitudeWarning("designPressureBarg", "1,000", "10 barg")).toContain("(1.000 or 1000)");
    expect(magnitudeWarning("impellerDiameterMm", "260 mm", "240 mm")).toBe(
      "Not a number the check can read: write the number alone (260), in the unit the field names.",
    );
    expect(magnitudeWarning("maxTemperatureC", "86 °F", "40 °C")).toContain("write the number alone (86)");
    expect(magnitudeWarning("densityMaxKgM3", "abc", "850 kg/m3")).toBe("Not a number the check can read. Saved like this, the check returns NEEDS_DATA.");
    // Exactly what the save reads as a number passes: no warning on these.
    for (const ok of ["260", " 260 ", "2.6e2", "-1", ".5"]) expect(numberWarning(ok), ok).toBeNull();
    // And a value warned about is one the check refuses.
    const raw = buildChange({ assetTag: "P-101", impellerDiameterMm: "9,5" });
    expect(checkRaw("X", raw, loadPlant()).status).toBe("NEEDS_DATA");
  });

  // Found by hand on PLANT-6 (dev 8.15.0): "-245" in the impeller field showed no warning (the
  // save comes back NEEDS_DATA "impeller diameter must be positive"), and "0,245" was offered as
  // "0.245 or 0245", a thousands reading no one means.
  it("names a zero or negative value the check refuses, before it is saved", () => {
    expect(magnitudeWarning("impellerDiameterMm", "-245", "240 mm")).toBe(
      "-245 is not a possible impeller diameter: it must be more than zero. Saved like this, the check returns NEEDS_DATA.",
    );
    expect(magnitudeWarning("speedRpm", "0", "2950 rpm")).toContain("is not a possible speed: it must be more than zero");
    expect(magnitudeWarning("densityMaxKgM3", "0", "850 kg/m3")).toContain("is not a possible density");
    expect(magnitudeWarning("shutoffHeadM", "-98", "95 m")).toBe(
      "-98 is not a possible shutoff head: it cannot be negative. Saved like this, the check returns NEEDS_DATA.",
    );
    // A gauge pressure below zero is a vacuum, which is real: no warning.
    expect(magnitudeWarning("suctionPressureMaxBarg", "-0.5", "1.5 barg")).toBeNull();
    // And each one warned about is one the check refuses.
    for (const [k, v] of [["impellerDiameterMm", "-245"], ["speedRpm", "0"], ["densityMaxKgM3", "0"], ["shutoffHeadM", "-98"]] as const) {
      expect(checkRaw("X", buildChange({ assetTag: "P-101", [k]: v }), loadPlant()).status, `${k} ${v}`).toBe("NEEDS_DATA");
    }
  });

  it("offers the thousands reading only where one is plausible", () => {
    expect(numberWarning("0,245")).toBe("Not a number the check can read: write it with a decimal point and no thousands separator (0.245).");
    expect(numberWarning("2,950")).toContain("(2.950 or 2950)");
  });

  it("is shown beside each field in the panel form", () => {
    const src = readFileSync(new URL("../src/frontend/margin.tsx", import.meta.url), "utf8");
    expect(src).toContain('import { magnitudeWarning } from "./magnitude"');
    expect(src).toContain("magnitudeWarning(f.key, p[f.key], eq?.current[f.key])");
  });
});
