import { describe, expect, it } from "vitest";
import { MOC_STATUSES } from "../backend/core/mocWorkflow.ts";

describe("the MOC lifecycle", () => {
  it("has the six OSHA 1910.119(l) states plus Rejected, with Closed and Rejected as the only done states", () => {
    expect(MOC_STATUSES.map((s) => s.name)).toEqual(["Draft", "Technical review", "Hazard review", "Approved", "Implemented (PSSR)", "Closed", "Rejected"]);
    expect(MOC_STATUSES.filter((s) => s.category === "DONE").map((s) => s.key)).toEqual(["closed", "rejected"]);
    expect(new Set(MOC_STATUSES.map((s) => s.ref)).size).toBe(MOC_STATUSES.length);
  });
});
