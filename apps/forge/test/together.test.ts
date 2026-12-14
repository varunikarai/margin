import { describe, expect, it, vi } from "vitest";
import { approvedOf, inForce } from "../backend/approved.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { buildRecord, replay } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMap } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import { type ApprovedChange, withApproved } from "../backend/core/together.ts";
import { nextStep, refusalMessage } from "../backend/core/verdict.ts";

const now = new Date("2026-12-12T09:00:00Z");
const plant = loadPlant();
const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const run = (id: string, raw: unknown, approved: ApprovedChange[]) => withApproved(checkRaw(id, raw, plant, now), raw, approved, plant);

const IMPELLER: ApprovedChange = { id: "MOC-4", change: demo("change-4") };
const SUCTION: ApprovedChange = { id: "MOC-8", change: demo("change-8") };

describe("a change checked together with the approved ones", () => {
  it("the sample pair: each may be approved alone, the second is refused", () => {
    expect(run("MOC-4", demo("change-4"), []).assessment.allowed).toBe(true);
    expect(run("MOC-8", demo("change-8"), []).assessment.allowed).toBe(true);
    const { assessment: a, counted } = run("MOC-8", demo("change-8"), [IMPELLER]);
    expect(a).toMatchObject({ status: "BLOCK", allowed: false, together: ["MOC-4"] });
    expect(a.headline).toBe("P-101 together with MOC-4, already approved: C2 10.24 barg ≥ E-101 design pressure 10.00 barg.");
    expect(counted).toEqual([IMPELLER]);
    expect(run("MOC-4", demo("change-4"), [SUCTION]).assessment.status).toBe("BLOCK");
  });

  it("the refusal says it is allowed alone, names the approved change and shows the arithmetic", () => {
    const a = run("MOC-8", demo("change-8"), [IMPELLER]).assessment;
    const m = refusalMessage(a);
    expect(m.split("\n")[0]).toBe(
      "Refused by Margin: P-101's change is allowed alone, but together with MOC-4, already approved, it exceeds E-101 design pressure, 10.24 barg against 10.00 barg. Do not approve both.",
    );
    expect(m).toContain("C2 on P-101: MOC-4 NEEDS_MOC, MOC-8 NEEDS_MOC alone, BLOCK together.");
    expect(m.split("\n").find((l) => /^[A-Z]+\d? [A-Z_]+( \(estimate\))?:$/.test(l))).toBe("B7 BLOCK:"); // the reason leads, so it is never what a long message loses
    expect(nextStep(a)).toContain("with MOC-4 already approved it does not");
    expect(plantMap(a, plant)!.line).toContain("Together with MOC-4, already approved: 10.24 barg");
  });

  it("a refusal lists the checks that decided, then the others, each once and never one that passed", () => {
    const a = checkRaw("MOC-6", demo("change-6"), plant, now);
    const short = { ...a, checks: a.checks.map((c) => ({ ...c, arithmetic: [`${c.checkId} line`] })) };
    expect(short.checks.map((c) => `${c.checkId} ${c.status}`)).toEqual(["C1 NEEDS_MOC", "C2 NEEDS_DATA", "C5 PASS"]);
    expect(refusalMessage(short).split("\n").slice(3, -1)).toEqual(["C2 NEEDS_DATA (estimate):", "  C2 line", "C1 NEEDS_MOC:", "  C1 line"]);
  });

  it("leaves the verdict as it is when nothing is approved, or only off the path, or the item itself", () => {
    const own = checkRaw("MOC-8", demo("change-8"), plant, now);
    for (const approved of [[], [{ id: "MOC-2", change: demo("change-2") }], [{ id: "MOC-8", change: demo("change-4") }], [{ id: "MOC-9", change: undefined }]]) {
      expect(withApproved(own, demo("change-8"), approved, plant)).toEqual({ assessment: own, counted: [] });
    }
  });

  it("adds a review line when both hold together but close to the limit, with what the review must cover", () => {
    const { assessment: a } = run("MOC-8", demo("change-8"), [{ id: "MOC-3", change: demo("change-3") }]);
    expect(a).toMatchObject({ status: "NEEDS_MOC", allowed: true, together: ["MOC-3"] });
    expect(a.checks.at(-1)).toMatchObject({
      checkId: "B7",
      status: "NEEDS_MOC",
      notes: ["MOC-3 is approved and not yet closed. The MOC review must cover the combined state above.", expect.stringContaining("within 10% of the design pressure of E-101")],
    });
    expect(a.headline).toBe(checkRaw("MOC-8", demo("change-8"), plant, now).headline);
  });

  it("keeps the change's own headline when the two verdicts are equal", () => {
    const same = { assetTag: "P-101", newSpec: { suctionPressureMax: { value: 1.5, unit: "barg" } } };
    const { assessment: a } = run("MOC-9", same, [{ id: "MOC-3", change: demo("change-3") }]);
    expect(a).toMatchObject({ status: "PASS", together: ["MOC-3"], headline: checkRaw("MOC-9", same, plant, now).headline });
  });

  it("a change its own checks refuse is returned as it is", () => {
    const own = checkRaw("MOC-1", demo("change-1"), plant, now);
    expect(withApproved(own, demo("change-1"), [SUCTION], plant).assessment).toBe(own);
  });

  it("two approved values for one field are refused as NEEDS_DATA, naming both", () => {
    const other = { assetTag: "P-101", newSpec: { suctionPressureMax: { value: 1.6, unit: "barg" } } };
    const a = run("MOC-8", demo("change-8"), [{ id: "MOC-9", change: other }]).assessment;
    expect(a.status).toBe("NEEDS_DATA");
    expect(refusalMessage(a).split("\n")[0]).toContain("cannot be approved together with MOC-9");
    expect(a.headline).toContain("MOC-8 sets 1.9 barg, MOC-9 sets 1.6 barg");
  });

  it("an approved change on this path that cannot be read is never a pass", () => {
    const bad = { assetTag: "P-101", newSpec: { impellerDiameter: { value: "260", unit: "mm" } } };
    expect(run("MOC-8", demo("change-8"), [{ id: "MOC-9", change: bad }]).assessment).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    // The same on equipment off the path does not matter here.
    expect(run("MOC-8", demo("change-8"), [{ id: "MOC-9", change: { ...bad, assetTag: "P-102" } }]).assessment.allowed).toBe(true);
  });

  it("names one, two or three approved changes as a sentence would", () => {
    const also = (id: string, newSpec: Record<string, unknown>): ApprovedChange => ({ id, change: { assetTag: "P-101", newSpec } });
    const more = [IMPELLER, also("MOC-5", { supplier: "Acme" }), also("MOC-6", { bearing: "ball" })];
    const by = (n: number) => run("MOC-8", demo("change-8"), more.slice(0, n)).assessment;
    expect([1, 2, 3].map((n) => by(n).headline.split(", already approved")[0])).toEqual(["P-101 together with MOC-4", "P-101 together with MOC-4 and MOC-5", "P-101 together with MOC-4, MOC-5 and MOC-6"]);
    expect(by(1).checks.at(-1)!.notes[0]).toContain("MOC-4 is approved and not yet closed");
    expect(by(2).checks.at(-1)!.notes[0]).toContain("MOC-4 and MOC-5 are approved and not yet closed");
  });

  it("the line carries the limit it exceeded and the maths of the check that decided", () => {
    const { assessment: a } = run("MOC-8", demo("change-8"), [IMPELLER]);
    expect(a.limits[0]).toMatchObject({ checkId: "B7", name: "E-101 design pressure", exceeded: true, limit: expect.closeTo(10, 9) });
    expect(a.checks.at(-1)).toMatchObject({ estimate: false, maths: { formula: expect.stringContaining("p_max") } });
  });

  it("a passing line adds no limit, is no estimate, and says what ran", () => {
    const mild = { assetTag: "P-102", newSpec: { suctionPressureMax: { value: 1.6, unit: "barg" } } };
    const own = checkRaw("MOC-9", mild, plant, now);
    const { assessment: a } = run("MOC-9", mild, [{ id: "MOC-2", change: demo("change-2") }]);
    expect(a.checks.at(-1)).toMatchObject({ checkId: "B7", status: "PASS" });
    expect(a).toMatchObject({ status: "NEEDS_MOC", headline: own.headline }); // a passing joint check never relaxes the change's own verdict
    expect(a.limits).toEqual(own.limits);
    expect(a.checks.at(-1)).toMatchObject({ estimate: false, notes: [], maths: { formula: expect.stringContaining("at once") } });
    expect(a.checks.at(-1)!.arithmetic).toEqual(expect.not.arrayContaining([expect.stringContaining("Combined state")]));
  });

  it("says when the combined pressure is an estimate", () => {
    const guess: ApprovedChange = { id: "MOC-9", change: { assetTag: "P-101", newSpec: { densityMax: { value: 900, unit: "kg/m3", source: "ESTIMATE" } } } };
    expect(run("MOC-8", demo("change-8"), [IMPELLER, guess]).assessment.checks.at(-1)).toMatchObject({ status: "BLOCK", estimate: true });
  });

  it("an approved value the engine refuses to read makes it NEEDS_DATA; a bug is thrown, never read as a verdict", () => {
    const cubit: ApprovedChange = { id: "MOC-9", change: { assetTag: "P-101", newSpec: { densityMax: { value: 850, unit: "cubit" } } } };
    const { assessment: a } = run("MOC-8", demo("change-8"), [cubit]);
    expect(a).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    expect(a.checks.at(-1)).toMatchObject({ estimate: false, arithmetic: [expect.stringContaining("cubit")] });
    expect(a.headline).not.toContain("Error");
    const broken: ApprovedChange = { id: "MOC-9", change: { assetTag: "P-101", get newSpec() { throw new TypeError("a bug"); } } };
    expect(() => run("MOC-8", demo("change-8"), [broken])).toThrow("a bug");
    const clock = vi.spyOn(Date.prototype, "toISOString");
    const own = checkRaw("MOC-8", demo("change-8"), plant, now);
    clock.mockImplementation(() => { throw new TypeError("another bug"); });
    try {
      expect(() => withApproved(own, demo("change-8"), [IMPELLER], plant)).toThrow("another bug");
    } finally {
      clock.mockRestore();
    }
  });

  it("the record keeps the approved changes that counted, so a replay reproduces the refusal", () => {
    const { assessment, counted } = run("MOC-8", demo("change-8"), [IMPELLER, { id: "MOC-2", change: demo("change-2") }]);
    const rec = buildRecord({ issueKey: "MOC-8", raw: demo("change-8"), plant, assessment, together: counted, surface: "validator", actor: {} });
    expect(rec.together).toEqual([IMPELLER]);
    const r = replay(rec, plant, now);
    expect(r.differences).toEqual([]);
    expect(r).toMatchObject({ reproduced: true, todayMatches: true });
    const { together: _, ...without } = rec;
    expect(replay(without, plant, now).reproduced).toBe(false);
  });
});

describe("which work items are in force", () => {
  const item = (key: string, statusName: string, raw: unknown = demo("change-4")) => ({ issue: { key, summary: "", statusName, statusCategory: "indeterminate" }, raw });

  it("Approved and Implemented (PSSR) count; drafts, reviews and closed items do not", () => {
    expect(["Draft", "Technical review", "Hazard review", "Approved", "Implemented (PSSR)", "Closed", "Rejected"].filter(inForce)).toEqual(["Approved", "Implemented (PSSR)"]);
  });

  it("leaves out the item being checked and items with no change", () => {
    const items = [item("MOC-4", "Approved"), item("MOC-5", "Approved", undefined), item("MOC-6", "Hazard review"), item("MOC-8", "Approved")];
    expect(approvedOf(items.map((i) => (i.issue.key === "MOC-5" ? { ...i, raw: undefined } : i)), "MOC-8").map((c) => c.id)).toEqual(["MOC-4"]);
  });
});
