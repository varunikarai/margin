import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { assess } from "../backend/core/verdict.ts";
import { gauge } from "../src/frontend/gauge.ts";

const now = new Date("2026-12-04T00:00:00Z");
const limitsOf = (slot: string) =>
  assess(parseChange("X", DEMO_CHANGES.find((d) => d.slot === slot)!.change), loadPlant(), now).limits;

describe("panel gauge on the demo changes", () => {
  it("P-101 at 260 mm: full bar, EXCEEDED, over by 0.80 barg", () => {
    const [l] = limitsOf("change-1");
    const g = gauge(l!);
    expect(g).toMatchObject({
      title: "C2 · E-101 design pressure",
      fill: 1,
      appearance: "default",
      state: { text: "EXCEEDED", appearance: "removed" },
      reading: "10.80 barg of 10.00 barg (108.0% of limit)",
      margin: "over by 0.80 barg",
    });
  });

  it("P-102 at 260 mm: the same 10.80 barg is 67.5% of a 16 barg exchanger", () => {
    const g = gauge(limitsOf("change-2")[0]!);
    expect(g.fill).toBeCloseTo(10.796848 / 16, 6);
    expect(g).toMatchObject({
      appearance: "success",
      state: { text: "WITHIN", appearance: "success" },
      reading: "10.80 barg of 16.00 barg (67.5% of limit)",
      margin: "5.20 barg headroom",
    });
  });

  it("every demo limit line gets a gauge that agrees with the engine", () => {
    for (const d of DEMO_CHANGES) {
      for (const l of limitsOf(d.slot)) {
        const g = gauge(l);
        expect(g.state.text).toBe(l.exceeded ? "EXCEEDED" : "WITHIN");
        expect(g.fill).toBeGreaterThanOrEqual(0);
        expect(g.fill).toBeLessThanOrEqual(1);
      }
    }
  });

  it("the C4 clock change has no value-vs-limit line, so no gauge", () => {
    expect(limitsOf("change-5")).toEqual([]);
  });
});

describe("gauge edge cases", () => {
  const base = { checkId: "C2", name: "E-1 design pressure", unit: "barg" };

  it("takes exceeded from the engine, not from rounding", () => {
    // 9.999999999995 rounds to 10.00 but the engine called it at the limit.
    const at = gauge({ ...base, value: 9.999999999995, limit: 10, exceeded: true });
    expect(at).toMatchObject({ fill: 1, state: { text: "EXCEEDED" }, margin: "at the limit" });
    // Rounds to 100.0% of the limit but the engine said within: the gauge says within.
    const near = gauge({ ...base, value: 9.9996, limit: 10, exceeded: false });
    expect(near.state.text).toBe("WITHIN");
    expect(near.fill).toBeLessThan(1);
  });

  it("clamps a negative value to an empty bar", () => {
    expect(gauge({ ...base, value: -0.5, limit: 10, exceeded: false }).fill).toBe(0);
  });

  it("does not divide by a zero limit", () => {
    const g = gauge({ ...base, value: 1, limit: 0, exceeded: true });
    expect(g.fill).toBe(1);
    expect(g.reading).toBe("1.00 barg of 0.00 barg (limit is zero)");
  });
});
