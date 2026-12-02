import { describe, expect, it } from "vitest";
import { type ForgeRule, type StatusRead, type WfRead, approvalTransitions, findOurRule, withValidator } from "../backend/core/workflow.ts";

const statuses: StatusRead[] = [
  { id: "1", name: "Backlog", statusCategory: "TODO", statusReference: "s-todo" },
  { id: "2", name: "In Progress", statusCategory: "IN_PROGRESS", statusReference: "s-prog" },
  { id: "3", name: "Done", statusCategory: "DONE", statusReference: "s-done" },
  { id: "9", name: "Unused", statusCategory: "TODO", statusReference: "s-unused" },
];

function wf(): WfRead {
  return {
    id: "wf1",
    name: "MOC workflow",
    version: { id: "v1", versionNumber: 3 },
    statuses: [
      { statusReference: "s-todo", properties: {}, layout: { x: 0, y: 0 } },
      { statusReference: "s-prog", properties: {} },
      { statusReference: "s-done" },
    ],
    transitions: [
      { id: "1", name: "Create", type: "INITIAL", toStatusReference: "s-todo", validators: [] },
      { id: "11", name: "Backlog", type: "GLOBAL", toStatusReference: "s-todo", conditions: {} },
      { id: "31", name: "Done", type: "GLOBAL", toStatusReference: "s-done", validators: [{ ruleKey: "system:other", parameters: {} }] },
    ],
  };
}

const APP = "36fdee43-6895-4bb2-a518-7bd076fcc4b7";
const rule: ForgeRule = {
  id: `ari:cloud:ecosystem::extension/${APP}/env/static/margin-change-validator`,
  ruleKey: "forge:expression-validator",
  ruleType: "Validator",
};

describe("findOurRule", () => {
  const other: ForgeRule = { id: "ari:cloud:ecosystem::extension/other-app/env/static/margin-change-validator", ruleKey: "forge:expression-validator", ruleType: "Validator" };
  const cond: ForgeRule = { ...rule, ruleType: "Condition" };

  it("matches our module key and app id only", () => {
    expect(findOurRule([other, cond, rule], "margin-change-validator", APP)).toBe(rule);
    expect(findOurRule([other], "margin-change-validator", APP)).toBeUndefined();
  });

  it("falls back to the module key when the app id is unknown", () => {
    expect(findOurRule([other], "margin-change-validator")).toBe(other);
  });
});

describe("withValidator", () => {
  it("targets transitions into a DONE status, never the initial one", () => {
    expect(approvalTransitions(wf(), statuses).map((t) => t.id)).toEqual(["31"]);
  });

  it("adds our validator after the existing ones and builds a valid update body", () => {
    const u = withValidator(wf(), statuses, rule)!;
    expect(u.added).toEqual(["Done"]);
    const t = u.workflows[0]!.transitions.find((x) => x.id === "31")!;
    expect(t.validators).toEqual([
      { ruleKey: "system:other", parameters: {} },
      { ruleKey: "forge:expression-validator", parameters: { key: rule.id } },
    ]);
    // Other transitions are left as they were, minus an empty conditions object.
    const backlog = u.workflows[0]!.transitions.find((x) => x.id === "11")!;
    expect(backlog.validators).toBeUndefined();
    expect("conditions" in backlog).toBe(false);
    expect(u.workflows[0]).toMatchObject({ id: "wf1", version: { id: "v1", versionNumber: 3 } });
    // Every status reference gets properties (required by the update API).
    expect(u.workflows[0]!.statuses.every((s) => typeof s.properties === "object")).toBe(true);
    // Only statuses the workflow uses are sent.
    expect(u.statuses.map((s) => s.statusReference)).toEqual(["s-todo", "s-prog", "s-done"]);
  });

  it("is idempotent: nothing to do once attached", () => {
    const w = wf();
    w.transitions[2]!.validators!.push({ ruleKey: "forge:expression-validator", parameters: { key: rule.id } });
    expect(withValidator(w, statuses, rule)).toBeUndefined();
  });

  it("does not mutate the workflow it read", () => {
    const w = wf();
    withValidator(w, statuses, rule);
    expect(w.transitions[2]!.validators).toHaveLength(1);
    expect(w.transitions[1]!.conditions).toEqual({});
  });

  it("refuses a workflow with no approval transition", () => {
    const w = wf();
    w.transitions = w.transitions.filter((t) => t.id !== "31");
    expect(() => withValidator(w, statuses, rule)).toThrow(/no transition into a DONE status/);
  });

  it("keeps a real condition group", () => {
    const w = wf();
    w.transitions[1]!.conditions = { operation: "ALL", conditions: [{ ruleKey: "system:x" }] };
    const u = withValidator(w, statuses, rule)!;
    expect(u.workflows[0]!.transitions[1]!.conditions).toEqual({ operation: "ALL", conditions: [{ ruleKey: "system:x" }] });
  });
});
