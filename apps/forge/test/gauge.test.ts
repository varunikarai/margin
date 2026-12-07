import { describe, expect, it } from "vitest";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { assess } from "../backend/core/verdict.ts";
import { CHECK_NAMES as EXPLAIN_NAMES } from "../backend/core/explain.ts";
import { CHECK_NAMES, gauge } from "../src/frontend/gauge.ts";

const now = new Date("2026-12-04T00:00:00Z");
const assessOf = (slot: string) => assess(parseChange("X", DEMO_CHANGES.find((d) => d.slot === slot)!.change), loadPlant(), now);
const limitsOf = (slot: string) => assessOf(slot).limits;
/** The gauge as the panel draws it: with the deciding check's status and estimate flag. */
const panelGauges = (slot: string) => {
  const a = assessOf(slot);
  return a.limits.map((l) => gauge(l, a.checks.find((c) => c.checkId === l.checkId)));
};

describe("panel gauge on the demo changes", () => {
  it("P-101 at 260 mm: full bar, EXCEEDED, over by 0.80 barg", () => {
    const [l] = limitsOf("change-1");
    const g = gauge(l!);
    expect(g).toMatchObject({
      title: "Pump shutoff pressure vs E-101 design pressure (C2)",
      fill: 1,
      color: "danger",
      state: { text: "EXCEEDED", appearance: "removed" },
      reading: "10.80 barg of 10.00 barg (108.0% of limit)",
      margin: "over by 0.80 barg",
    });
  });

  it("P-102 at 260 mm: the same 10.80 barg is 67.5% of a 16 barg exchanger", () => {
    const g = gauge(limitsOf("change-2")[0]!);
    expect(g.fill).toBeCloseTo(10.796848 / 16, 6);
    expect(g).toMatchObject({
      limitAt: 1,
      color: "success",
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

  it("puts the limit tick where the limit is: at the end when within, short of the end when over", () => {
    // MOC-13: 10.80 barg into a 10.00 barg exchanger. The track runs to 10.80, the tick at 10.00.
    const [over] = limitsOf("change-1");
    expect(gauge(over!).limitAt).toBeCloseTo(10 / 10.796848, 6);
    expect(gauge({ ...base, value: 5, limit: 10, exceeded: false })).toMatchObject({ fill: 0.5, limitAt: 1 });
    expect(gauge({ ...base, value: 9.999999999995, limit: 10, exceeded: true }).limitAt).toBe(1);
    expect(gauge({ ...base, value: 1, limit: 0, exceeded: true }).limitAt).toBe(0);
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

describe("an estimate the engine could not confirm is never a green within", () => {
  // Found by hand on MOC-18 (245 mm, NEEDS_DATA, approval refused): the gauge read a green
  // "WITHIN, 0.24 barg headroom", the same as an approvable item.
  it("P-101 at 245 mm, no vendor curve: NOT CONFIRMED, grey bar, headroom on an estimate", () => {
    const a = assessOf("change-6");
    expect(a.status).toBe("NEEDS_DATA");
    const [g] = panelGauges("change-6");
    expect(g).toMatchObject({
      color: "neutral",
      state: { text: "NOT CONFIRMED", appearance: "moved" },
      reading: "9.76 barg of 10.00 barg (97.6% of limit)",
      margin: "0.24 barg headroom on an estimate",
    });
    expect(g!.ariaLabel).toContain("not confirmed");
  });

  it("P-101 at 260 mm: still EXCEEDED, and says the 0.80 barg rests on an estimate", () => {
    const [g] = panelGauges("change-1");
    expect(g).toMatchObject({ state: { text: "EXCEEDED" }, margin: "over by 0.80 barg on an estimate" });
  });

  it("P-101 with the vendor curve (100 m): a firm WITHIN, no estimate", () => {
    const [g] = panelGauges("change-4");
    expect(g).toMatchObject({ color: "success", state: { text: "WITHIN", appearance: "success" } });
    expect(g!.margin).not.toContain("estimate");
  });

  it("an estimate the engine still decided on (P-102, 16 barg exchanger) stays green and is labelled", () => {
    const [g] = panelGauges("change-2");
    expect(g).toMatchObject({ color: "success", state: { text: "WITHIN · ESTIMATE" }, margin: "5.20 barg headroom on an estimate" });
  });

  it("on every demo change: green only when the line is within and the check is not NEEDS_DATA on an estimate", () => {
    for (const d of DEMO_CHANGES) {
      const a = assessOf(d.slot);
      for (const l of a.limits) {
        const c = a.checks.find((x) => x.checkId === l.checkId)!;
        const g = gauge(l, c);
        const green = g.state.appearance === "success";
        expect(green, d.slot).toBe(!l.exceeded && !(c.estimate && c.status === "NEEDS_DATA"));
      }
    }
  });

  it("the plain check names match the MCP explanation's", () => {
    expect(CHECK_NAMES).toEqual(EXPLAIN_NAMES);
  });
});
