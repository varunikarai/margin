import { describe, expect, it } from "vitest";
import { type Change, DEFAULT_CONFIG, evaluate } from "@margin/engine";
import {
  DEMO_CHANGES,
  PLANT,
  type State,
  changeOf,
  fromHash,
  initialState,
  lineDefaults,
  pumpDefaults,
  run,
  setpointDefaults,
  toHash,
} from "../src/model.ts";
import { checksBlock, esc, statusKey, verdictBlock } from "../src/view.ts";

const now = new Date("2026-12-10T00:00:00Z");

/**
 * The eight seeded changes and the verdicts the Jira app pins for them
 * (apps/forge/test/demo.test.ts, EXPECTED). Copied, not imported: importing a
 * test file would run its tests here too.
 */
const PINNED: Record<string, { status: string; allowed: boolean; checks: string }> = {
  "change-1": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C2:BLOCK C5:BLOCK" },
  "change-2": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:PASS C5:PASS" },
  "change-3": { status: "PASS", allowed: true, checks: "C1:PASS C2:PASS C5:PASS" },
  "change-4": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:NEEDS_MOC C5:PASS" },
  "change-5": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C4:BLOCK" },
  "change-6": { status: "NEEDS_DATA", allowed: false, checks: "C1:NEEDS_MOC C2:NEEDS_DATA C5:PASS" },
  "change-7": { status: "BLOCK", allowed: false, checks: "C1:NEEDS_MOC C6:BLOCK" },
  "change-8": { status: "NEEDS_MOC", allowed: true, checks: "C1:NEEDS_MOC C2:NEEDS_MOC C5:PASS" },
};

const demo = (slot: string): State => ({ ...initialState(), mode: "demo", demo: slot });

/** The engine called directly, with no app code in between. */
function engineVerdict(raw: Record<string, unknown>) {
  const change: Change = {
    id: "direct",
    assetTag: raw["assetTag"] as string,
    type: raw["type"] as Change["type"],
    oldSpec: {},
    newSpec: Object.fromEntries(
      Object.entries(raw["newSpec"] as Record<string, unknown>).map(([k, v]) =>
        // The app records a value with no source as entered by a person (parseChange).
        typeof v === "object" && v !== null && !("source" in v) ? [k, { ...v, source: "USER" }] : [k, v],
      ),
    ),
  };
  if (typeof raw["expiry"] === "string") change.expiry = raw["expiry"];
  return evaluate(change, PLANT, DEFAULT_CONFIG, undefined, now);
}

describe("the eight demo changes", () => {
  it("are the eight the Jira app seeds", () => {
    expect(DEMO_CHANGES.map((d) => d.slot)).toEqual(Object.keys(PINNED));
  });

  for (const d of DEMO_CHANGES) {
    it(`${d.slot}: the playground's verdict is the pinned one and the engine's own`, () => {
      const a = run(demo(d.slot), now);
      const e = PINNED[d.slot]!;
      expect(a.status).toBe(e.status);
      expect(a.allowed).toBe(e.allowed);
      expect(a.checks.map((c) => `${c.checkId}:${c.status}`).join(" ")).toBe(e.checks);

      const v = engineVerdict(d.change);
      expect(a.status).toBe(v.status);
      expect(a.checks.map((c) => c.checkId)).toEqual(v.results.map((r) => r.checkId));
      // Every arithmetic step shown is the engine's, word for word.
      expect(a.checks.map((c) => c.arithmetic)).toEqual(v.results.map((r) => r.arithmetic));
    });
  }

  it("the page shows every arithmetic step of every check", () => {
    for (const d of DEMO_CHANGES) {
      const a = run(demo(d.slot), now);
      const html = checksBlock(a);
      for (const c of a.checks) for (const line of c.arithmetic) expect(html).toContain(esc(line));
    }
  });
});

describe("the pump editor", () => {
  const at = (impellerDiameter: number, extra: Partial<State["pump"]> = {}): State => {
    const base = pumpDefaults("P-101");
    return { ...initialState(), mode: "pump", pump: { ...base, ...extra, values: { ...base.values, ...extra.values, impellerDiameter } } };
  };

  it("flips PASS → NEEDS_DATA → BLOCK at the engine's thresholds as the impeller grows from 240 mm", () => {
    expect(run(at(240), now).status).toBe("PASS");
    expect(run(at(240.5), now).status).toBe("NEEDS_DATA");
    expect(run(at(245), now).status).toBe("NEEDS_DATA");
    expect(run(at(248.5), now).status).toBe("NEEDS_DATA");
    expect(run(at(249), now).status).toBe("BLOCK");
    expect(run(at(260), now).status).toBe("BLOCK");
  });

  it("260 mm with no vendor curve is demo change-1; with the 100 m curve it is change-4", () => {
    expect(changeOf(at(260))).toEqual({ assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm", source: "USER" } } });
    const firm = run(at(260, { flags: { vendorCurve: true }, values: { shutoffHead: 100 } }), now);
    expect(firm.status).toBe(run(demo("change-4"), now).status);
    expect(firm.limits[0]!.value).toBeCloseTo(9.8385, 4);
  });

  it("sends a new speed only when it differs from the record", () => {
    expect((changeOf(at(240)) as { newSpec: object }).newSpec).not.toHaveProperty("speed");
    const faster = run(at(240, { values: { speed: 3100 } }), now);
    expect(faster.checks.find((c) => c.checkId === "C2")!.maths.inputs.map((i) => i.name)).toContain("speed.new");
  });

  it("an impeller past the casing maximum is refused as input, never passed", () => {
    const a = run(at(275), now);
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.allowed).toBe(false);
    expect(a.checks[0]!.checkId).toBe("INPUT");
  });
});

describe("the setpoint and line editors", () => {
  it("V-201 with its trip at 13.6 barg, above the 13.5 barg relief set, is BLOCK (C3)", () => {
    const a = run({ ...initialState(), mode: "setpoint" }, now);
    expect(a.status).toBe("BLOCK");
    expect(a.checks.find((c) => c.checkId === "C3")!.status).toBe("BLOCK");
  });

  it("a setpoint edit sends only the layers that changed; none changed is the app's own refusal", () => {
    const e = setpointDefaults("V-201");
    const a = run({ ...initialState(), mode: "setpoint", setpoint: e }, now);
    expect(a.checks[0]!.checkId).toBe("INPUT");
    expect(a.allowed).toBe(false);
  });

  it("L-101 made closable is demo change-7: 36.82 barg against 10.00", () => {
    const a = run({ ...initialState(), mode: "line", line: lineDefaults("L-101") }, now);
    expect(a.status).toBe("BLOCK");
    expect(a.headline).toContain("36.82 barg");
  });
});

describe("the page state in the URL", () => {
  it("round-trips every mode", () => {
    const states: State[] = [demo("change-6"), { ...initialState(), mode: "pump" }, { ...initialState(), mode: "setpoint" }, { ...initialState(), mode: "line" }];
    for (const s of states) {
      const back = fromHash(toHash(s));
      expect(back.mode).toBe(s.mode);
      expect(changeOf(back)).toEqual(changeOf(s));
    }
  });

  it("ignores what it cannot read", () => {
    const base = initialState();
    expect(fromHash("#demo=change-99", base)).toEqual(base);
    expect(fromHash("#pump=NOPE", base)).toEqual(base);
    expect(fromHash("#pump=P-101&impellerDiameter=abc", base).pump.values["impellerDiameter"]).toBe(240);
    expect(fromHash("<script>", base)).toEqual(base);
  });
});

describe("the verdict block", () => {
  it("shows all four statuses, marks the verdict's, and says what Jira's Approve does", () => {
    const a = run(demo("change-1"), now);
    const html = verdictBlock(a);
    for (const s of ["BLOCK", "NEEDS_DATA", "NEEDS_MOC", "PASS"]) expect(html).toContain(`lz-${s}`);
    expect(statusKey("BLOCK").match(/aria-current/g)).toHaveLength(1);
    expect(html).toContain("approval refused");
    expect(verdictBlock(run(demo("change-3"), now))).toContain("may be approved");
  });

  it("escapes what it shows", () => {
    expect(esc(`<img src=x onerror="a">&'`)).toBe("&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;");
  });
});
