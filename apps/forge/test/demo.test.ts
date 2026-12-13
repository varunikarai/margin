import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMap } from "../backend/core/plantMap.ts";
import { assess, nextStep } from "../backend/core/verdict.ts";

const now = new Date("2026-12-10T00:00:00Z");

/** What each seeded change must produce. The demo depends on these. */
const EXPECTED: Record<string, { status: string; allowed: boolean; checks: string }> = {
  "change-1": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C2:BLOCK C5:BLOCK" },
  "change-2": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:PASS C5:PASS" },
  "change-3": { status: "PASS", allowed: true, checks: "C1:PASS C2:PASS C5:PASS" },
  "change-4": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:NEEDS_MOC C5:PASS" },
  "change-5": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C4:BLOCK" },
  "change-6": { status: "NEEDS_DATA", allowed: false, checks: "C1:NEEDS_MOC C2:NEEDS_DATA C5:PASS" },
  "change-7": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C6:BLOCK" },
  "change-8": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:NEEDS_MOC C5:PASS" },
};

describe("seeded demo changes", () => {
  it("has eight, with unique slots and summaries", () => {
    expect(DEMO_CHANGES).toHaveLength(8);
    expect(new Set(DEMO_CHANGES.map((d) => d.slot)).size).toBe(8);
    expect(new Set(DEMO_CHANGES.map((d) => d.summary)).size).toBe(8);
  });

  for (const d of DEMO_CHANGES) {
    it(`${d.slot} (${d.summary}) gives ${EXPECTED[d.slot]!.status}`, () => {
      const a = assess(parseChange(d.slot, d.change), loadPlant(), now);
      const e = EXPECTED[d.slot]!;
      expect(a.status).toBe(e.status);
      expect(a.allowed).toBe(e.allowed);
      expect(a.checks.map((c) => `${c.checkId}:${c.status}`).join(" ")).toBe(e.checks);
    });
  }

  it("covers every verdict the engine can give", () => {
    const seen = new Set(DEMO_CHANGES.map((d) => assess(parseChange(d.slot, d.change), loadPlant(), now).status));
    expect([...seen].sort()).toEqual(["BLOCK", "NEEDS_DATA", "NEEDS_MOC", "PASS"]);
  });

  it("the vendor curve turns the P-101 swap from BLOCK into a firm below-limit result", () => {
    const est = assess(parseChange("a", DEMO_CHANGES[0]!.change), loadPlant(), now);
    const firm = assess(parseChange("b", DEMO_CHANGES[3]!.change), loadPlant(), now);
    expect(est.limits[0]!.exceeded).toBe(true);
    expect(firm.limits[0]).toMatchObject({ exceeded: false });
    expect(firm.limits[0]!.value).toBeCloseTo(9.8385, 4);
    expect(firm.checks.find((c) => c.checkId === "C2")!.estimate).toBe(false);
    // 1.6% under the limit: the approver is told what the review must confirm, and the map does not draw it green.
    expect(nextStep(firm)).toContain("confirms the pump's shutoff head");
    // With room to spare (P-102, 10.80 of 16 barg) only C1 asks for the review, so the head is not mentioned.
    expect(nextStep(assess(parseChange("c", DEMO_CHANGES[1]!.change), loadPlant(), now))).toMatch(/^Approval may proceed: this work item is the MOC review/);
    expect(plantMap(firm, loadPlant())!.nodes.find((n) => n.tag === "E-101")).toMatchObject({ tone: "NEEDS_MOC", word: "MOC REVIEW", failing: false });
  });

  it("change-7 is the Williams pattern (M-33): L-101 closed in full of water reaches 36.82 barg, above its 10.00 barg design", () => {
    const a = assess(parseChange("c7", DEMO_CHANGES[6]!.change), loadPlant(), now);
    expect(DEMO_CHANGES[6]!.change["assetTag"]).toBe("L-101");
    expect(a.checks.find((c) => c.checkId === "C6")!.status).toBe("BLOCK");
    expect(a.headline).toContain("36.82 barg");
    expect(a.headline).toContain("10.00 barg");
  });
});
