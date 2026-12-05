import { describe, expect, it } from "vitest";
import { APPROVAL_PATH, MOC_STATUSES, MOC_TRANSITIONS } from "../backend/core/mocWorkflow.ts";

describe("the MOC lifecycle", () => {
  it("has the six OSHA 1910.119(l) states plus Rejected, with Closed and Rejected as the only done states", () => {
    expect(MOC_STATUSES.map((s) => s.name)).toEqual(["Draft", "Technical review", "Hazard review", "Approved", "Implemented (PSSR)", "Closed", "Rejected"]);
    expect(MOC_STATUSES.filter((s) => s.category === "DONE").map((s) => s.key)).toEqual(["closed", "rejected"]);
    expect(new Set(MOC_STATUSES.map((s) => s.ref)).size).toBe(MOC_STATUSES.length);
  });

  it("only reaches Approved through both reviews, and only reaches Closed through Approved and implementation", () => {
    const into = (to: string) => MOC_TRANSITIONS.filter((t) => t.to === to).flatMap((t) => t.from);
    expect(into("approved")).toEqual(["hazard"]);
    expect(into("hazard")).toEqual(["technical"]);
    expect(new Set(into("closed"))).toEqual(new Set(["implemented"]));
    expect(into("implemented")).toEqual(["approved"]);
  });

  it("can reach every status from Draft, and leave every status but Closed", () => {
    const seen = new Set(["draft"]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of MOC_TRANSITIONS) {
        if (t.from.some((f) => seen.has(f)) && !seen.has(t.to)) {
          seen.add(t.to);
          grew = true;
        }
      }
    }
    expect(seen.size).toBe(MOC_STATUSES.length);
    for (const s of MOC_STATUSES.filter((x) => x.key !== "closed")) {
      expect(MOC_TRANSITIONS.some((t) => t.from.includes(s.key)), s.key).toBe(true);
    }
  });

  it("places the approval gate on Approve only and the close gate on Close only", () => {
    expect(MOC_TRANSITIONS.filter((t) => t.gate).map((t) => [t.name, t.gate])).toEqual([
      ["Approve", "approval"],
      ["Close", "close"],
    ]);
  });

  it("offers a decision for an overdue temporary change: removed (to Closed) or extended (back to review)", () => {
    const removed = MOC_TRANSITIONS.find((t) => t.name === "Close: temporary change removed")!;
    const extend = MOC_TRANSITIONS.find((t) => t.name === "Extend: new review")!;
    expect([removed.from, removed.to, removed.gate]).toEqual([["implemented"], "closed", undefined]);
    expect([extend.from, extend.to]).toEqual([["implemented"], "technical"]);
  });

  it("walks the approval path by name from Draft to Approved", () => {
    let at = "draft";
    for (const name of APPROVAL_PATH) {
      const t = MOC_TRANSITIONS.find((x) => x.name === name)!;
      expect(t.from).toContain(at);
      at = t.to;
    }
    expect(at).toBe("approved");
  });
});
