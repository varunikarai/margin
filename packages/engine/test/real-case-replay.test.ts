/**
 * Published incidents replayed through C1 to C6 (replay/real-cases.json).
 * Every input in the fixture comes from the report named next to it; an
 * input no report gives is left out. Method and results:
 * docs/REAL-CASE-REPLAY.md.
 *
 * These tests pin what the engine says today. They do not change it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Change, type EngineConfig, type Equipment, type Measured, evaluate } from "../src/index.ts";

interface ReplayCase {
  id: string;
  plant: Equipment[];
  change: Change;
  config: EngineConfig;
  expected: {
    status: string;
    checks: Record<string, string>;
    c6Missing?: string[];
    c4DaysLeft?: number;
  };
}

interface Fixture {
  cases: ReplayCase[];
  sensitivity: { caseId: string; thresholdBarPerK: number; beta: Measured };
  screened: { id: string; result: string }[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(new URL("../../../replay/real-cases.json", import.meta.url), "utf8"),
);
const byId = (id: string) => fixture.cases.find((c) => c.id === id)!;
const run = (c: ReplayCase) => evaluate(c.change, c.plant, c.config);

describe("real-case replay: every case gives the verdict recorded in the fixture", () => {
  for (const c of fixture.cases) {
    it(`${c.id}: ${c.expected.status}`, () => {
      const v = run(c);
      expect(v.status).toBe(c.expected.status);
      const got = Object.fromEntries(v.results.map((r) => [r.checkId, r.status]));
      expect(got).toEqual(c.expected.checks);
    });
  }
});

describe("real-case replay: the reasons behind each verdict", () => {
  it("R1 Williams: C6 asks for exactly β and κ, the two values no public source gives", () => {
    const c = byId("R1-williams-2001-reboiler-valves");
    const c6 = run(c).results.find((r) => r.checkId === "C6")!;
    for (const m of c.expected.c6Missing!) expect(c6.arithmetic.join(" ")).toContain(m);
    // The published values were read: pressure, both temperatures, design pressure.
    expect(c6.arithmetic.join(" ")).not.toMatch(/blocked-in pressure|blocked-in temperature|maximum temperature|design pressure/);
  });

  it("R1 Williams: C1 reads the valve change as not a replacement in kind", () => {
    const c1 = run(byId("R1-williams-2001-reboiler-valves")).results.find((r) => r.checkId === "C1")!;
    expect(c1.arithmetic.join(" ")).toContain("canBeBlockedIn: false → true");
  });

  it("R2 Texas City stack: C1 overrules the replacement-in-kind label on the diameter", () => {
    const c1 = run(byId("R2-texas-city-1997-blowdown-stack")).results.find((r) => r.checkId === "C1")!;
    expect(c1.arithmetic.join(" ")).toContain("stackInsideDiameter: 36 in → 34 in");
  });

  it("R2 Texas City stack: the verdict holds for every inside diameter the report allows (below 34 in)", () => {
    const c = byId("R2-texas-city-1997-blowdown-stack");
    for (const d of [20, 30, 32.9, 33.999]) {
      const change = { ...c.change, newSpec: { stackInsideDiameter: { value: d, unit: "in", source: "USER" as const } } };
      expect(evaluate(change, c.plant, c.config).status).toBe("NEEDS_MOC");
    }
  });

  it("R3 Texas City trailer: C4 passes it, 37 days left at the time of the explosion (a miss)", () => {
    const c4 = run(byId("R3-texas-city-2004-temporary-trailer")).results.find((r) => r.checkId === "C4")!;
    expect(c4.outputs["daysLeft"]).toEqual({ value: byId("R3-texas-city-2004-temporary-trailer").expected.c4DaysLeft, unit: "d" });
  });

  it("R3 Texas City trailer: PASS at any hour of 2005-03-23, with or without the site's offset", () => {
    const c = byId("R3-texas-city-2004-temporary-trailer");
    for (const t of ["2005-03-23T00:00:00Z", "2005-03-23T19:20:00Z", "2005-03-23T23:59:59Z"]) {
      for (const siteUtcOffset of [undefined, "-06:00", "-05:00"]) {
        const config = { ...c.config, now: t, ...(siteUtcOffset ? { siteUtcOffset } : {}) };
        const c4 = evaluate(c.change, c.plant, config).results.find((r) => r.checkId === "C4")!;
        expect(c4.status).toBe("PASS");
        expect([37, 38, 39]).toContain(c4.outputs["daysLeft"]?.value);
      }
    }
  });

  it("R3 Texas City trailer: at the published instant, 37 days with no site offset and 38 at Central time", () => {
    const c = byId("R3-texas-city-2004-temporary-trailer");
    const days = (siteUtcOffset?: string) =>
      evaluate(c.change, c.plant, { ...c.config, ...(siteUtcOffset ? { siteUtcOffset } : {}) }).results.find((r) => r.checkId === "C4")!
        .outputs["daysLeft"]?.value;
    expect(days()).toBe(37);
    expect(days("-05:00")).toBe(38);
  });

  it("R4 Flixborough: the verdict holds for every bypass diameter the report allows (at most 20 in)", () => {
    const c = byId("R4-flixborough-1974-reactor-bypass");
    for (const d of [18, 19.25, 20]) {
      const change = { ...c.change, newSpec: { internalDiameter: { value: d, unit: "in", source: "USER" as const } } };
      expect(evaluate(change, c.plant, c.config).status).toBe("NEEDS_MOC");
    }
  });
});

describe("real-case replay: sensitivity of R1 (not plant data)", () => {
  const s = fixture.sensitivity;
  const c = byId(s.caseId);
  const withRatio = (factor: number) => {
    const ratioPaPerK = s.thresholdBarPerK * 1e5 * factor;
    const kappa = s.beta.value / ratioPaPerK;
    const change: Change = {
      ...c.change,
      newSpec: {
        ...c.change.newSpec,
        thermalExpansionCoeff: s.beta,
        compressibility: { value: kappa, unit: "1/Pa", source: "ESTIMATE", ref: "sensitivity sweep, not plant data" },
      },
    };
    return evaluate(change, c.plant, c.config).results.find((r) => r.checkId === "C6")!;
  };

  it("the stated threshold is the published numbers' own arithmetic: 176 psi over 61.111 K", () => {
    const psi = 6894.757293168361;
    const dT = (187 - 77) * (5 / 9);
    expect(((300 - 124) * psi) / dT / 1e5).toBeCloseTo(s.thresholdBarPerK, 4);
  });

  it("β/κ 1% above the threshold: BLOCK", () => {
    expect(withRatio(1.01).status).toBe("BLOCK");
  });

  it("β/κ 1% below the threshold: PASS", () => {
    expect(withRatio(0.99).status).toBe("PASS");
  });
});

describe("real-case replay: findings for the check authors", () => {
  // F1, closed by C6-1.3.0. C6 used to read its inputs on a 'line' only, so the
  // Williams reboiler, the case the basis cites for C6, entered as its real
  // kind (an exchanger) gave C1's NEEDS_MOC alone. C6 now covers a closed-in
  // exchanger shell, and the verdict is the same as for the line entry.
  it("F1: C6 runs on the Williams reboiler entered as an exchanger, with the line entry's verdict", () => {
    const c = byId("R1-williams-2001-reboiler-valves");
    const plant = c.plant.map((e) => ({ ...e, kind: "exchanger" as const }));
    const asShell = evaluate(c.change, plant, c.config).results.find((r) => r.checkId === "C6");
    const asLine = evaluate(c.change, c.plant, c.config).results.find((r) => r.checkId === "C6")!;
    expect(asShell).toBeDefined();
    expect(asShell!.status).toBe(asLine.status);
    expect(asShell!.outputs).toEqual(asLine.outputs);
  });

  // Kept as a marker: this one still fails today.

  // F2. C1 notes a requester's label it ignored, matching "in kind" with a
  // space. The CSB's own spelling, "replacement-in-kind", has a hyphen and is
  // not noted. The verdict is unaffected (C1 never uses the label); only the
  // note is missing.
  it.fails("F2: C1 notes the label when it is written replacement-in-kind", () => {
    const c1 = run(byId("R2-texas-city-1997-blowdown-stack")).results.find((r) => r.checkId === "C1")!;
    expect(c1.notes.join(" ")).toContain("was not used: only the specification decides");
  });
});

describe("real-case replay: the fixture keeps its own rules", () => {
  it("every screened item is NEEDS_DATA or EXCLUDED, never a verdict without a run", () => {
    for (const s of fixture.screened) expect(["NEEDS_DATA", "EXCLUDED"]).toContain(s.result);
  });

  it("every number the engine reads carries a reference", () => {
    for (const c of fixture.cases) {
      const values = [
        ...c.plant.flatMap((e) => Object.values(e.design)),
        ...Object.values(c.change.oldSpec),
        ...Object.values(c.change.newSpec),
      ].filter((v): v is Measured => typeof v === "object" && v !== null && "value" in v);
      for (const v of values) expect(v.ref, `${c.id}: ${JSON.stringify(v)}`).toBeTruthy();
    }
  });
});
