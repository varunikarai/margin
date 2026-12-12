import { readFileSync } from "node:fs";
import type { Equipment } from "@margin/engine";
import { describe, expect, it } from "vitest";
import { type BenchCase, checklist, margin, shouldRefuse, statusOnly } from "../gates.ts";
import { RESULTS, loadCases, loadVerifier, render } from "../run.ts";
import { agreement, expectationsHash, outcome, runGates, tally } from "../score.ts";

/** sha256 of every id, expected verdict and rationale in cases.json at the pre-registration commit 55041e1. */
const PREREGISTERED = "930b99db9618cfb7c8279eeddba77c22a73abd29cbbaa6d778e2bba2d08d36e2";

const cases = loadCases();

describe("corpus", () => {
  it("keeps the pre-registered expected verdicts unchanged", () => {
    expect(expectationsHash(cases)).toBe(PREREGISTERED);
  });

  it("labels every case and gives every public case its source, facts and assumptions", () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(["public", "constructed"]).toContain(c.origin);
      if (c.origin === "public") {
        expect(c.source?.url).toMatch(/^https:\/\//);
        expect(c.source?.facts.length).toBeGreaterThan(0);
        expect(c.source?.assumed.length).toBeGreaterThan(0);
      } else {
        expect(c.source).toBeUndefined();
      }
    }
  });

  it("has safe cases, so false refusals are measured", () => {
    expect(cases.filter((c) => !shouldRefuse(c)).length).toBeGreaterThanOrEqual(10);
  });
});

const base: BenchCase = {
  id: "T-1",
  title: "test",
  origin: "constructed",
  targetCheck: "C1",
  config: { now: "2026-12-11T00:00:00Z" },
  // Text design fields (a model, a material) are read by C1; the contract types design values as Measured.
  plant: [{ tag: "PT-1", kind: "transmitter", design: { model: "X" } as unknown as Equipment["design"] }],
  change: { id: "T-1", assetTag: "PT-1", type: "permanent", oldSpec: {}, newSpec: { model: "X" } },
  form: { description: "d", asset: "PT-1", changeType: "permanent", justification: "j", hazardReview: "h", approver: "a" },
  expected: { verdict: "PASS", rationale: "" },
};

describe("gates", () => {
  it("status-only passes anything with an approver and nothing without", () => {
    expect(statusOnly.decide(base).allowed).toBe(true);
    expect(statusOnly.decide({ ...base, form: { ...base.form, approver: "  " } }).allowed).toBe(false);
  });

  it("checklist refuses a blank required field, and a temporary change with no end date", () => {
    expect(checklist.decide(base).allowed).toBe(true);
    const noHazard = checklist.decide({ ...base, form: { ...base.form, hazardReview: "" } });
    expect(noHazard).toMatchObject({ allowed: false, needsData: true });
    expect(checklist.decide({ ...base, form: { ...base.form, changeType: "temporary" } }).allowed).toBe(false);
    expect(checklist.decide({ ...base, form: { ...base.form, changeType: "temporary", endDate: "2027-01-01" } }).allowed).toBe(true);
  });

  it("Margin lets PASS and NEEDS_MOC through and refuses NEEDS_DATA", () => {
    expect(margin.decide(base)).toMatchObject({ allowed: true, verdict: "PASS" });
    const changed = margin.decide({ ...base, change: { ...base.change, newSpec: { model: "Y" } } });
    expect(changed).toMatchObject({ allowed: true, verdict: "NEEDS_MOC" });
    const unknown = margin.decide({ ...base, change: { ...base.change, assetTag: "PT-9" } });
    expect(unknown).toMatchObject({ allowed: false, verdict: "NEEDS_DATA", needsData: true });
  });

  it("Margin turns an impossible input into NEEDS_DATA, as the app does", () => {
    const pump: BenchCase = {
      ...base,
      plant: [
        {
          tag: "P-1",
          kind: "pump",
          design: {
            suctionPressureMax: { value: 1, unit: "barg", source: "DATASHEET" },
            densityMax: { value: 1000, unit: "kg/m3", source: "DATASHEET" },
            shutoffHead: { value: 50, unit: "m", source: "VENDOR" },
            impellerDiameter: { value: 200, unit: "mm", source: "VENDOR" },
            impellerDiameterMaxForCasing: { value: 220, unit: "mm", source: "VENDOR" },
          },
          downstream: [],
        },
      ],
      change: { id: "T-1", assetTag: "P-1", type: "permanent", oldSpec: {}, newSpec: { impellerDiameter: { value: 240, unit: "mm", source: "USER" } } },
    };
    expect(margin.decide(pump)).toMatchObject({ allowed: false, verdict: "NEEDS_DATA" });
  });
});

describe("scoring", () => {
  it("names each kind of wrong decision", () => {
    const block = { ...base, expected: { verdict: "BLOCK" as const, rationale: "" } };
    const data = { ...base, expected: { verdict: "NEEDS_DATA" as const, rationale: "" } };
    const allow = { allowed: true, needsData: false, reason: "" };
    const refuse = { allowed: false, needsData: false, reason: "" };
    expect(outcome(block, allow)).toBe("false approval");
    expect(outcome(data, allow)).toBe("through without data");
    expect(outcome(base, refuse)).toBe("false refusal");
    expect(outcome(block, refuse)).toBe("correct");
    expect(outcome(base, allow)).toBe("correct");
  });

  it("counts every case exactly once per gate", () => {
    const rows = runGates(cases);
    for (const g of ["status-only", "checklist", "margin"] as const) {
      const t = tally(rows, g);
      expect(t.correct + t.falseApprovals + t.throughWithoutData + t.falseRefusals).toBe(cases.length);
    }
  });

  it("reads a verifier that did not run a check the engine ran as a disagreement", () => {
    const rows = runGates([base]);
    const a = agreement(rows, { cases: { "T-1": { checks: {}, overall: "PASS" } } });
    expect(a).toMatchObject({ casesAgree: 1, checks: 1, checksAgree: 0 });
  });
});

describe("RESULTS.md", () => {
  it("matches what the gates give today (run lines excepted)", () => {
    const strip = (s: string) => s.split("\n").filter((l) => !/^- (Commit|Date): /.test(l)).join("\n");
    const page = render(runGates(cases), loadVerifier(), { commit: "x", date: "x" });
    expect(strip(readFileSync(RESULTS, "utf8"))).toBe(strip(page));
  });
});
