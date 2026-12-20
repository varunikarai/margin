/**
 * What the approver reads names what the check found: an overdue temporary
 * change is not "a design limit exceeded", and one with no end date is asked
 * for its end date, not for vendor pump data.
 */
import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { nextStep, refusalLead } from "../backend/core/verdict.ts";

const plant = loadPlant();
const now = new Date("2026-12-12T09:00:00Z");
const demo = (slot: string) => structuredClone(DEMO_CHANGES.find((d) => d.slot === slot)!.change) as Record<string, unknown>;

describe("an overdue temporary change (demo change 5)", () => {
  const a = checkRaw("MOC-5", demo("change-5"), plant, now);

  it("is refused by C4 alone", () => {
    expect(a.status).toBe("BLOCK");
    expect(a.checks.filter((c) => c.status === "BLOCK").map((c) => c.checkId)).toEqual(["C4"]);
  });

  it("is refused as past its end date, not as a design limit exceeded", () => {
    expect(refusalLead(a)).toMatch(/is a temporary change past its approved end date\. Do not approve\.$/);
    expect(refusalLead(a)).not.toContain("exceeds");
    expect(a.headline).not.toContain("exceeds a design limit");
  });
});

describe("a temporary change with no end date (demo change 2, made temporary)", () => {
  const raw: Record<string, unknown> = { ...demo("change-2"), type: "temporary" };
  delete raw["expiry"];
  const a = checkRaw("MOC-2", raw, plant, now);

  it("is NEEDS_DATA from C4", () => {
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.checks.some((c) => c.checkId === "C4" && c.status === "NEEDS_DATA")).toBe(true);
  });

  it("is asked for its end date, not for vendor pump data", () => {
    expect(nextStep(a)).toContain("Add the approved end date of this temporary change");
    expect(nextStep(a)).not.toContain("vendor shutoff head");
  });
});

describe("the estimate", () => {
  it("is not called conservative: the engineering basis gives no source for that", () => {
    for (const d of DEMO_CHANGES) expect(nextStep(checkRaw("MOC-1", d.change, plant, now))).not.toContain("conservative");
  });
});
