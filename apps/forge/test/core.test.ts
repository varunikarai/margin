import { describe, expect, it } from "vitest";
import { ChangeDataError, parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { MAX_MESSAGE_LENGTH, assess, inputProblem, nextStep, refusalMessage } from "../backend/core/verdict.ts";

const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;

describe("parseChange", () => {
  it("parses the demo change", () => {
    const c = parseChange("MOC-3", demo("change-1"));
    expect(c).toMatchObject({ id: "MOC-3", assetTag: "P-101", type: "permanent" });
    expect(c.newSpec["impellerDiameter"]).toEqual({ value: 260, unit: "mm", source: "USER" });
    expect(c.oldSpec).toEqual({});
  });

  it("defaults the type to permanent and keeps a given source", () => {
    const c = parseChange("X", { assetTag: "P-101", newSpec: { shutoffHead: { value: 120, unit: "m", source: "VENDOR" } } });
    expect(c.type).toBe("permanent");
    expect(c.newSpec["shutoffHead"]).toMatchObject({ source: "VENDOR" });
  });

  it.each([
    [undefined, /no proposed change/],
    [null, /no proposed change/],
    ["P-101", /JSON object/],
    [[], /JSON object/],
    [{ newSpec: { a: 1 } }, /assetTag/],
    [{ assetTag: " ", newSpec: { a: 1 } }, /assetTag/],
    [{ assetTag: "P-101", type: "forever", newSpec: { a: 1 } }, /type/],
    [{ assetTag: "P-101" }, /newSpec is empty/],
    [{ assetTag: "P-101", newSpec: {} }, /newSpec is empty/],
    [{ assetTag: "P-101", newSpec: [] }, /newSpec must be an object/],
    [{ assetTag: "P-101", newSpec: { d: { value: "260", unit: "mm" } } }, /finite number/],
    [{ assetTag: "P-101", newSpec: { d: { value: Number.NaN, unit: "mm" } } }, /finite number/],
    [{ assetTag: "P-101", newSpec: { d: { value: 260 } } }, /unit/],
    [{ assetTag: "P-101", newSpec: { d: { value: 260, unit: "mm", source: "GUESS" } } }, /source/],
    [{ assetTag: "P-101", newSpec: { d: null } }, /must be a number/],
    [{ assetTag: "P-101", newSpec: { d: Number.POSITIVE_INFINITY } }, /finite/],
  ])("rejects %j", (raw, msg) => {
    expect(() => parseChange("X", raw)).toThrow(ChangeDataError);
    expect(() => parseChange("X", raw)).toThrow(msg);
  });

  it("refuses a permanent change written over REST whose newSpec holds only notes, with buildChange's wording", () => {
    const notesOnly = { assetTag: "E-101", type: "permanent", newSpec: { notes: "raise the alarm to 9.5 barg" } };
    expect(() => parseChange("MOC-40", notesOnly)).toThrow(ChangeDataError);
    expect(() => parseChange("MOC-40", notesOnly)).toThrow(/^the change sets no design value; newSpec.notes is recorded, never checked/);
    // The type defaults to permanent, so a change without one is refused the same way.
    expect(() => parseChange("MOC-40", { assetTag: "E-101", newSpec: { notes: "x" } })).toThrow(/sets no design value/);
  });

  it("refuses an end date on a change written over REST that is not temporary, so C4 is never skipped", () => {
    const past = { assetTag: "P-102", newSpec: { impellerDiameter: { value: 250, unit: "mm" } }, expiry: "2020-01-01" };
    // Read as permanent, this came back NEEDS_MOC, allowed; as temporary it is BLOCK.
    expect(checkRaw("MOC-43", { ...past, type: "temporary" }, loadPlant())).toMatchObject({ status: "BLOCK", allowed: false });
    expect(() => parseChange("MOC-43", past)).toThrow(/^the change has an end date \(expiry\) but no type/);
    expect(() => parseChange("MOC-43", { ...past, type: "permanent" })).toThrow(/^a permanent change has an end date/);
    expect(checkRaw("MOC-43", past, loadPlant())).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    // An empty or null expiry is no end date.
    expect(parseChange("MOC-43", { ...past, expiry: null }).type).toBe("permanent");
    expect(parseChange("MOC-43", { ...past, expiry: "" }).type).toBe("permanent");
  });

  it("keeps a temporary change with notes only (C4 checks its end date) and notes beside a design value", () => {
    expect(parseChange("MOC-41", { assetTag: "E-101", type: "temporary", expiry: "2026-12-31", newSpec: { notes: "bypass" } }).newSpec).toEqual({ notes: "bypass" });
    expect(parseChange("MOC-42", { assetTag: "E-101", newSpec: { notes: "x", alarmHigh: { value: 9.5, unit: "barg" } } }).newSpec).toHaveProperty("alarmHigh");
  });

  it("answers NEEDS_DATA, not PASS, for the notes-only change by key", () => {
    const a = checkRaw("MOC-40", { assetTag: "E-101", type: "permanent", newSpec: { notes: "raise the alarm to 9.5 barg" } }, loadPlant());
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.allowed).toBe(false);
  });
});

describe("assess on the demo plant", () => {
  const plant = loadPlant();
  const now = new Date("2026-12-04T00:00:00Z");

  it("change #1 (P-101 → 260 mm) is BLOCK and refused, with the shutoff against E-101", () => {
    const a = assess(parseChange("MOC-3", demo("change-1")), plant, now);
    expect(a.status).toBe("BLOCK");
    expect(a.allowed).toBe(false);
    expect(a.limits[0]).toMatchObject({ checkId: "C2", name: "E-101 design pressure", limit: 10, unit: "barg", exceeded: true });
    expect(a.limits[0]!.value).toBeCloseTo(10.7968, 4);
    expect(a.headline).toBe("P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.");
    expect(a.checks.map((c) => [c.checkId, c.status])).toEqual([["C1", "NEEDS_MOC"], ["C2", "BLOCK"], ["C5", "BLOCK"]]);
    // One comparison line, from C2. C5 never gets a "below the limit" line it did not compute.
    expect(a.limits).toHaveLength(1);
    expect(a.computedAt).toBe(now.toISOString());
  });

  it("change #2 (P-102 → 260 mm) is NEEDS_MOC and may be approved", () => {
    const a = assess(parseChange("MOC-4", demo("change-2")), plant, now);
    expect(a.status).toBe("NEEDS_MOC");
    expect(a.allowed).toBe(true);
    expect(a.limits[0]).toMatchObject({ name: "E-102 design pressure", limit: 16, exceeded: false });
    expect(a.headline).toContain("10.80 barg < E-102 design pressure 16.00 barg");
  });

  it("never reports a value at or above a limit as below it", () => {
    for (const d of DEMO_CHANGES) {
      const a = assess(parseChange(d.slot, d.change), plant, now);
      for (const l of a.limits) expect(l.exceeded).toBe(l.value >= l.limit);
    }
  });

  it("a replacement in kind passes", () => {
    const a = assess(parseChange("X", { assetTag: "P-102", newSpec: { impellerDiameter: { value: 240, unit: "mm" } } }), plant, now);
    expect(a.status).toBe("PASS");
    expect(a.allowed).toBe(true);
  });

  it("an unknown tag is NEEDS_DATA and refused", () => {
    const a = assess(parseChange("X", { assetTag: "p-101", newSpec: { impellerDiameter: { value: 260, unit: "mm" } } }), plant, now);
    expect(a.status).toBe("NEEDS_DATA");
    expect(a.allowed).toBe(false);
  });

  it("a unit named like a JavaScript built-in is an unknown unit: NEEDS_DATA and refused, not a crash", () => {
    const a = checkRaw("X", { assetTag: "P-101", newSpec: { impellerDiameter: { value: 260, unit: "mm" }, densityMax: { value: 850, unit: "toString" } } }, plant, now);
    expect(a).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    expect(a.headline + a.checks.flatMap((c) => c.arithmetic).join(" ")).toContain('Unknown unit "toString"');
  });

  it("an impeller beyond the casing maximum is an input error, not a verdict", () => {
    expect(() => assess(parseChange("X", { assetTag: "P-101", newSpec: { impellerDiameter: { value: 280, unit: "mm" } } }), plant, now)).toThrow(
      /casing maximum/,
    );
  });
});

describe("refusalMessage", () => {
  const plant = loadPlant();

  it("carries the verdict, the failing checks' arithmetic and the engine version", () => {
    const msg = refusalMessage(assess(parseChange("MOC-3", demo("change-1")), plant));
    expect(msg).toContain("\n\nMargin: BLOCK. P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.\n");
    expect(msg).toContain("p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg");
    expect(msg).toContain("C2 BLOCK (estimate):");
    expect(msg).toMatch(/Engine \d+\.\d+\.\d+/);
    expect(msg.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });

  it("never uses the forbidden failure words", () => {
    for (const d of DEMO_CHANGES) {
      const msg = refusalMessage(assess(parseChange(d.slot, d.change), plant));
      expect(msg).not.toMatch(/burst|rupture|explo/i);
    }
  });

  it("cuts a long trace before the engine version, never the version itself", () => {
    const a = assess(parseChange("MOC-3", demo("change-1")), plant);
    const long = { ...a, checks: a.checks.map((c) => ({ ...c, arithmetic: [...c.arithmetic, "y".repeat(3000)] })) };
    const msg = refusalMessage(long);
    expect(msg.length).toBe(MAX_MESSAGE_LENGTH);
    expect(msg).toMatch(/…\nEngine \d+\.\d+\.\d+\. Open the Margin panel for the full trace\.$/);
  });

  it("is capped at the maximum length", () => {
    const a = inputProblem("X", "P-101", new Error("x".repeat(5000)));
    const msg = refusalMessage(a);
    expect(msg.length).toBe(MAX_MESSAGE_LENGTH);
    expect(msg.endsWith("…")).toBe(true);
  });

  it("an input problem is NEEDS_DATA and refused", () => {
    const a = inputProblem("MOC-9", "?", new ChangeDataError("MOC-9 has no proposed change recorded"));
    expect(a).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    expect(refusalMessage(a)).toContain("MOC-9 has no proposed change recorded");
  });
});

describe("nextStep", () => {
  const a = (slot: string) => assess(parseChange("MOC-1", demo(slot)), loadPlant(), new Date("2026-12-03T00:00:00Z"));

  it("tells the approver what to do next for every verdict", () => {
    expect(nextStep(a("change-5"))).toMatch(/end date/);
    expect(nextStep(a("change-3"))).toMatch(/^Approval may proceed/);
    expect(nextStep(a("change-1"))).toMatch(/^Do not approve\./);
    expect(nextStep(a("change-1"))).toContain("vendor");
    expect(nextStep(a("change-2"))).toMatch(/^Approval may proceed/);
    expect(nextStep(inputProblem("MOC-1", "?", new Error("no change")))).toMatch(/^Record or correct the change/);
  });

  it("names the missing data for NEEDS_DATA", () => {
    const nd = assess(parseChange("MOC-1", demo("change-6")), loadPlant(), new Date("2026-12-03T00:00:00Z"));
    expect(nd.status).toBe("NEEDS_DATA");
    expect(nextStep(nd)).toMatch(/^Add the missing data/);
  });
});

describe("BLOCK headlines without a design-pressure line", () => {
  it("names an overdue temporary change as overdue", () => {
    const a = assess(parseChange("MOC-5", demo("change-5")), loadPlant(), new Date("2026-12-10T00:00:00Z"));
    expect(a.status).toBe("BLOCK");
    expect(a.headline).toBe("E-101: C4 temporary change past its approved end.");
  });
});

describe("C3 through the app", () => {
  it("refuses a relief set pressure raised above design, and says to restore the order", () => {
    const c = parseChange("MOC-30", { assetTag: "PSV-101", newSpec: { setPressure: { value: 10.5, unit: "barg" } } });
    const a = assess(c, loadPlant(), new Date("2026-12-05T00:00:00Z"));
    expect(a.status).toBe("BLOCK");
    expect(a.allowed).toBe(false);
    const c3 = a.checks.find((x) => x.checkId === "C3")!;
    expect(c3.status).toBe("BLOCK");
    expect(c3.arithmetic.join("\n")).toContain("relief set 10.500 barg > design 10.000 barg");
    expect(nextStep(a)).toMatch(/out of order/);
  });

  it("headlines an alarm moved above its trip as out of order, not as a design limit", () => {
    const c = parseChange("MOC-31", { assetTag: "V-201", newSpec: { alarmHigh: { value: 12.5, unit: "barg" } } });
    const a = assess(c, loadPlant(), new Date("2026-12-05T00:00:00Z"));
    expect(a.status).toBe("BLOCK");
    expect(a.headline).toBe("V-201: C3 protection layers out of order.");
  });

  it("leaves the pump demo changes alone: C3 does not run on them", () => {
    const a = assess(parseChange("MOC-1", demo("change-1")), loadPlant(), new Date("2026-12-05T00:00:00Z"));
    expect(a.checks.map((x) => x.checkId)).not.toContain("C3");
  });
});

