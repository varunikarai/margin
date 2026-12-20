/**
 * The approval and close gates at the edges their other tests do not reach.
 * The mutation run (packages/engine/mutation, --gate) listed these rows.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn() }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn(async () => undefined), listRecords: vi.fn(async () => []) }));
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));

import type { Equipment } from "@margin/engine";
import { approvedChanges } from "../backend/approved.ts";
import { checkAndRecordRaw } from "../backend/check.ts";
import { run as close } from "../backend/closeValidator.ts";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import type { VerdictRecord } from "../backend/core/history.ts";
import { MOC_STATUSES, MOC_TRANSITIONS, closeGate, gateTransitions, isTemplateSetup } from "../backend/core/mocWorkflow.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { type Assessment, MAX_MESSAGE_LENGTH, assess, nextStep, refusalMessage } from "../backend/core/verdict.ts";
import { clearPending, markApproved, markPending } from "../backend/ledger.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { indexVerdict } from "../backend/search.ts";
import { run as approve } from "../backend/validator.ts";

const plant = loadPlant();
const now = new Date("2026-12-12T09:00:00Z");
const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = { issue: { key: "MOC-8" }, transition: { from: { id: "1" }, to: { id: "2" } } };
const inForce = vi.mocked(approvedChanges);

beforeEach(() => {
  inForce.mockReset().mockResolvedValue([{ id: "MOC-4", change: demo("change-4") }]);
  vi.mocked(readChangeProperty).mockReset().mockResolvedValue(demo("change-8"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the in-force ledger, written by the gate alone", () => {
  const calls = () => [markPending, clearPending, markApproved].map((f) => vi.mocked(f).mock.calls.length);
  beforeEach(() => [markPending, clearPending, markApproved].forEach((f) => vi.mocked(f).mockClear()));

  it("refused together with the others: the pending entry is taken out again", async () => {
    expect(await approve(event)).toMatchObject({ result: false });
    expect(calls()).toEqual([1, 1, 0]);
    expect(clearPending).toHaveBeenCalledWith("MOC-8");
  });

  it("allowed: pending, then approved, and nothing is cleared", async () => {
    inForce.mockResolvedValue([]);
    expect(await approve(event)).toEqual({ result: true });
    expect(calls()).toEqual([1, 0, 1]);
  });

  it("refused on its own, or checked from another surface: the ledger is not touched", async () => {
    vi.mocked(readChangeProperty).mockResolvedValue(demo("change-1"));
    expect(await approve(event)).toMatchObject({ result: false });
    for (const slot of ["change-1", "change-8"]) await checkAndRecordRaw("MOC-8", demo(slot), { surface: "panel", who: {} } as never);
    await checkAndRecordRaw("MOC-8", demo("change-8"), { surface: "validator", who: {}, alone: true } as never);
    expect(calls()).toEqual([0, 0, 0]);
  });
});

describe("approve and close", () => {
  it("both refuse an event with no work item, and say so", async () => {
    for (const gate of [approve, close]) {
      for (const bad of [{}, { issue: {} }, undefined]) expect(await gate(bad as never)).toEqual({ result: false, errorMessage: "Margin: no work item in the transition event, so no check ran." });
    }
  });

  it("Approve counts the changes already approved, as approved; Close does not", async () => {
    expect((await approve(event)).errorMessage).toContain("together with MOC-4, already approved");
    expect(inForce).toHaveBeenCalledWith("MOC-8", true);
    inForce.mockClear();
    expect(await close(event)).toEqual({ result: true });
    expect(inForce).not.toHaveBeenCalled();
  });

  it("other surfaces read the changes as they are now, and a change refused on its own reads none", async () => {
    await checkAndRecordRaw("MOC-8", demo("change-8"), { surface: "panel-save", who: {} }, plant);
    expect(inForce).toHaveBeenCalledWith("MOC-8", false);
    inForce.mockClear();
    await checkAndRecordRaw("MOC-3", demo("change-1"), { surface: "validator", who: {} }, plant);
    expect(inForce).not.toHaveBeenCalled();
  });

  it("Approve refuses when the approved changes cannot be read", async () => {
    inForce.mockRejectedValue(new Error("HTTP 503"));
    expect(await approve(event)).toMatchObject({ result: false, errorMessage: expect.stringContaining("HTTP 503") });
  });

  it("reports a search copy it could not write, beside the verdict", async () => {
    vi.mocked(indexVerdict).mockResolvedValueOnce("HTTP 403");
    expect(await checkAndRecordRaw("MOC-8", demo("change-8"), { surface: "validator", who: {}, alone: true }, plant)).toMatchObject({ indexError: "HTTP 403", assessment: { allowed: true } });
  });

  it("Close stands on an approval that still covers the change, whatever the rules say today", () => {
    const refused = assess(parseChange("MOC-3", demo("change-1")), plant, now);
    const approved = { at: now.toISOString(), status: "NEEDS_MOC" } as VerdictRecord;
    expect(closeGate(refused, { approved, plantChanged: false, changeEdited: false })).toEqual({ allowed: true });
    expect(closeGate(refused, { approved, plantChanged: true, changeEdited: false }).allowed).toBe(false);
  });
});

describe("reading the stored change", () => {
  const parse = (more: Record<string, unknown>) => parseChange("MOC-9", { assetTag: "P-101", newSpec: { stages: 3 }, ...more });

  it("keeps plain numbers, references and the summary", () => {
    const c = parse({ newSpec: { stages: 3, impellerDiameter: { value: 250, unit: " mm ", ref: "sheet 4" } }, summary: "two stages more" });
    expect(c.newSpec).toEqual({ stages: 3, impellerDiameter: { value: 250, unit: "mm", source: "USER", ref: "sheet 4" } });
    expect(c.summary).toBe("two stages more");
    expect(() => parse({ newSpec: { stages: Number.NaN } })).toThrow("must be a finite number");
  });

  it("refuses values stored under a name it does not read, instead of approving the rest without them", async () => {
    const alarm = { alarmHigh: { value: 50, unit: "barg" } };
    inForce.mockResolvedValue([]);
    for (const extra of [{ proposedSetpoints: alarm }, { newspec: alarm }, { new_spec: alarm }, { changes: [alarm] }]) {
      vi.mocked(readChangeProperty).mockResolvedValue({ assetTag: "E-101", newSpec: { supplier: "Acme" }, ...extra });
      expect(await approve(event)).toMatchObject({ result: false, errorMessage: expect.stringContaining(`values under "${Object.keys(extra)[0]}"`) });
    }
    for (const harmless of [{}, { proposedSetpoints: {} }, { proposedSetpoints: null }, { ticket: "A-1" }]) {
      vi.mocked(readChangeProperty).mockResolvedValue({ assetTag: "E-101", newSpec: { supplier: "Acme" }, ...harmless });
      expect(await approve(event)).toEqual({ result: true });
    }
  });

  it("drops a reference, summary or end date that is not text, so C4 asks for the date", () => {
    const c = parse({ type: "temporary", newSpec: { impellerDiameter: { value: 250, unit: "mm", ref: 4 } }, summary: 5, expiry: 20261201 });
    expect(Object.keys(c).sort()).toEqual(["assetTag", "id", "newSpec", "oldSpec", "type"]);
    expect(c.newSpec["impellerDiameter"]).not.toHaveProperty("ref");
    expect(assess(c, plant, now).checks.find((k) => k.checkId === "C4")?.status).toBe("NEEDS_DATA");
  });
});

describe("the limit a verdict shows", () => {
  const m = (value: number, unit: string) => ({ value, unit, source: "VENDOR" as const });
  const site = (limits: [string, number][], pump = {}): Equipment[] => [
    { tag: "P-1", kind: "pump", downstream: limits.map(([t]) => t), design: { suctionPressureMax: m(1.5, "barg"), densityMax: m(850, "kg/m3"), shutoffHead: m(95, "m"), impellerDiameter: m(240, "mm"), ...pump } },
    ...limits.map(([tag, bar]): Equipment => ({ tag, kind: "vessel", design: { designPressure: m(bar, "barg") }, reliefBasis: { psvTag: "PSV-1", scenariosCovered: ["blocked outlet: P-1"] } })),
    { tag: "PSV-1", kind: "psv", design: { setPressure: m(9, "barg"), ratedCapacity: m(20, "m3/h") } },
  ];
  const shown = (p: Equipment[], newSpec: Record<string, unknown> = { densityMax: m(850, "kg/m3") }) => assess(parseChange("MOC-9", { assetTag: "P-1", newSpec }), p, now);

  it("is the tightest of those downstream, wherever it is listed, and the first of equals", () => {
    for (const order of [[["E-1", 20], ["E-2", 12], ["E-3", 16]], [["E-2", 12], ["E-1", 20]], [["E-1", 20], ["E-2", 12]], [["E-2", 12], ["E-1", 12]]] as [string, number][][]) {
      expect(shown(site(order)).limits).toMatchObject([{ name: "E-2 design pressure", limit: 12, exceeded: false }]);
    }
  });

  it("exactly at the limit counts as at it, and names the valve that carries it", () => {
    const a = shown(site([["E-1", 10]], { shutoffHead: m(0, "m"), suctionPressureMax: m(10, "barg"), flowAtRelievingPressure: m(18, "m3/h") }), { suctionPressureMax: m(10, "barg") });
    expect(a).toMatchObject({ status: "NEEDS_MOC", limits: [{ exceeded: true, carriedBy: "PSV-1" }] });
    expect(nextStep(a)).toContain("confirms PSV-1's relief basis");
  });

  it("is left out when C2 had no pressure to compare", () => {
    expect(shown(site([["E-1", 10]]).map((e) => (e.tag === "P-1" ? { ...e, design: {} } : e))).limits).toEqual([]);
  });
});

describe("what the approver reads", () => {
  const verdict = (status: Assessment["status"], ids: string[], more: Partial<Assessment> = {}, estimate = false): Assessment =>
    ({ changeId: "MOC-9", assetTag: "P-1", status, allowed: false, headline: "h", limits: [], engineVersion: "0.1.0", computedAt: "", checks: ids.map((checkId) => ({ checkId, status, arithmetic: ["a"], notes: [], estimate, formulaVersion: "" })), ...more }) as unknown as Assessment;

  it("the next step follows from the check that decided", () => {
    expect(nextStep(verdict("BLOCK", ["C6"]))).toContain("add thermal relief");
    expect(nextStep(verdict("BLOCK", ["C2", "C6"]))).toContain("Change the proposal so it stays below the limit");
    expect(nextStep(verdict("BLOCK", ["C2"]))).not.toContain("estimate");
    expect(nextStep(verdict("BLOCK", ["C2"], {}, true))).toContain("this verdict rests on an estimate");
    expect(nextStep(verdict("NEEDS_DATA", ["B7"], { together: ["MOC-4", "MOC-5"] }))).toContain("Settle this change with MOC-4 and MOC-5");
    expect(nextStep(verdict("NEEDS_DATA", ["C2"]))).toContain("Add the missing data");
  });

  it("a message fits 1,000 characters: whole up to there, cut before the engine line past it", () => {
    const footer = "\nEngine 0.1.0. Open the Margin panel for the full trace.";
    const of = (n: number) => refusalMessage(verdict("BLOCK", [], { headline: "x".repeat(n) }));
    const fixed = of(0).length;
    expect([MAX_MESSAGE_LENGTH, of(0).endsWith(`Margin: BLOCK. ${footer}`)]).toEqual([1000, true]);
    expect(of(1000 - fixed)).toHaveLength(1000);
    expect(of(1000 - fixed).endsWith(`x${footer}`)).toBe(true);
    expect(of(1001 - fixed)).toHaveLength(1000);
    expect(of(1001 - fixed).endsWith(`x…${footer}`)).toBe(true);
  });
});

describe("finding the gates in a workflow", () => {
  const statuses = MOC_STATUSES.map((s) => ({ statusReference: s.ref, name: s.name, statusCategory: s.category, id: s.key }));
  const ref = (key: string) => MOC_STATUSES.find((s) => s.key === key)!.ref;
  const all = MOC_TRANSITIONS.map((t) => ({ id: t.id, name: t.name, type: t.type, toStatusReference: ref(t.to) }));
  const gates = (transitions: unknown[]) => gateTransitions({ id: "w", name: "W", transitions } as never, statuses as never);

  it("finds both, skips an initial transition, and throws when either is gone", () => {
    expect(gates([...all, { id: "999", name: "Approve", type: "INITIAL", toStatusReference: ref("approved") }])).toEqual({ approval: new Set(["31"]), close: new Set(["51"]) });
    expect(() => gates(all.filter((t) => t.id !== "31"))).toThrow('no "Approve" transition');
    expect(() => gates(all.filter((t) => t.id !== "51"))).toThrow('no "Close" transition');
  });

  it("one template status is a template setup; none is not", () => {
    expect([isTemplateSetup([{ name: "Done" }] as never), isTemplateSetup([])]).toEqual([true, false]);
  });
});
