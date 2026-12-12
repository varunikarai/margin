import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import {
  APPROVAL_PATH,
  MOC_STATUSES,
  MOC_TRANSITIONS,
  MOC_WORKFLOW_NAME,
  type SiteStatus,
  closeGate,
  gateTransitions,
  isTemplateSetup,
  mocCreateBody,
  planStatuses,
  statusMappings,
} from "../backend/core/mocWorkflow.ts";
import { approvalState, buildRecord, changeHash, hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { type ForgeRule, type StatusRead, type WfRead, withValidators } from "../backend/core/workflow.ts";

const byKey = (k: string) => MOC_STATUSES.find((s) => s.key === k)!;

/** The workflow as Jira reads it back after the create: same refs, ids assigned. */
function readBack(): { wf: WfRead; statuses: StatusRead[] } {
  const { body } = mocCreateBody([]);
  const w = body.workflows[0]!;
  return {
    wf: { id: "wf-moc", name: w.name, version: { id: "v", versionNumber: 1 }, statuses: w.statuses, transitions: w.transitions },
    statuses: body.statuses.map((s, i) => ({ ...s, id: String(10100 + i) })),
  };
}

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

describe("mocCreateBody", () => {
  it("creates a global workflow with unique transition ids, links from real statuses, and no validators yet", () => {
    const { body, notes } = mocCreateBody([]);
    expect(notes).toEqual([]);
    expect(body.scope).toEqual({ type: "GLOBAL" });
    const w = body.workflows[0]!;
    expect(w.name).toBe(MOC_WORKFLOW_NAME);
    expect(new Set(w.transitions.map((t) => t.id)).size).toBe(w.transitions.length);
    const refs = new Set(body.statuses.map((s) => s.statusReference));
    expect(w.statuses.every((s) => refs.has(s.statusReference))).toBe(true);
    for (const t of w.transitions) {
      expect(refs.has(t.toStatusReference)).toBe(true);
      expect(t.links.every((l) => refs.has(l.fromStatusReference))).toBe(true);
      expect(t.validators).toEqual([]);
    }
    expect(w.transitions.filter((t) => t.type === "INITIAL")).toHaveLength(1);
    const approve = w.transitions.find((t) => t.name === "Return to draft")!;
    expect(approve.links).toHaveLength(3);
    expect(body.statuses.every((s) => !("id" in s))).toBe(true);
  });
});

describe("planStatuses", () => {
  const site: SiteStatus[] = [
    { id: "3", name: "Done", statusCategory: "DONE", scope: { type: "GLOBAL" } },
    { id: "10050", name: "approved", statusCategory: "DONE", description: "JSM approvals", scope: { type: "GLOBAL" } },
    { id: "10060", name: "Draft", statusCategory: "TODO", scope: { type: "PROJECT" } },
    { id: "10070", name: "Closed", statusCategory: "DONE", scope: { type: "GLOBAL" } },
  ];

  it("reuses a global status with our name by id, exactly as it is, and says when its category differs", () => {
    const { statuses, notes } = planStatuses(site);
    const approved = statuses.find((s) => s.statusReference === byKey("approved").ref)!;
    expect(approved).toEqual({ id: "10050", name: "approved", statusCategory: "DONE", statusReference: byKey("approved").ref, description: "JSM approvals" });
    expect(notes).toEqual([expect.stringContaining('"approved" already exists as DONE')]);
    expect(statuses.find((s) => s.statusReference === byKey("closed").ref)?.id).toBe("10070");
  });

  it("does not reuse a project-scoped status; creates ours instead", () => {
    const draft = planStatuses(site).statuses.find((s) => s.statusReference === byKey("draft").ref)!;
    expect(draft.id).toBeUndefined();
    expect(draft.name).toBe("Draft");
  });
});

describe("gateTransitions", () => {
  it("finds Approve and Close by name and target in the workflow Jira read back", () => {
    const { wf, statuses } = readBack();
    const g = gateTransitions(wf, statuses);
    expect([...g.approval]).toEqual(["31"]);
    expect([...g.close]).toEqual(["51"]);
  });

  it("refuses a workflow whose Approve transition was removed: there is nowhere safe to put the check", () => {
    const { wf, statuses } = readBack();
    wf.transitions = wf.transitions.filter((t) => t.name !== "Approve");
    expect(() => gateTransitions(wf, statuses)).toThrow(/no "Approve" transition/);
  });

  it("puts both of Margin's validators in one update, and nothing on the decision transitions", () => {
    const { wf, statuses } = readBack();
    const g = gateTransitions(wf, statuses);
    const approval: ForgeRule = { id: "ari:x/static/margin-change-validator", ruleKey: "forge:expression-validator" };
    const close: ForgeRule = { id: "ari:x/static/margin-close-validator", ruleKey: "forge:expression-validator" };
    const update = withValidators(wf, statuses, [
      { rule: approval, transitionIds: g.approval },
      { rule: close, transitionIds: g.close },
    ])!;
    expect(update.added).toEqual(["Approve", "Close"]);
    const t = (name: string) => update.workflows[0]!.transitions.find((x) => x.name === name)!;
    expect(t("Approve").validators).toEqual([{ ruleKey: "forge:expression-validator", parameters: { key: approval.id } }]);
    expect(t("Close").validators).toEqual([{ ruleKey: "forge:expression-validator", parameters: { key: close.id } }]);
    expect(t("Close: temporary change removed").validators).toEqual([]);
    expect(update.statuses).toHaveLength(MOC_STATUSES.length);
  });
});

describe("isTemplateSetup", () => {
  const st = (name: string, statusCategory: StatusRead["statusCategory"]): StatusRead => ({ name, statusCategory, statusReference: name });
  it("is true only for the template's To Do / In Progress / Done", () => {
    expect(isTemplateSetup([st("To Do", "TODO"), st("In Progress", "IN_PROGRESS"), st("Done", "DONE")])).toBe(true);
    expect(isTemplateSetup([st("To Do", "TODO"), st("Awaiting sign-off", "IN_PROGRESS"), st("Done", "DONE")])).toBe(false);
    expect(isTemplateSetup([])).toBe(false);
  });

  it("is true for the Kanban template as the dev site has it (found by hand: setup left MOC alone)", () => {
    expect(isTemplateSetup([st("Done", "DONE"), st("Selected for Development", "TODO"), st("In Progress", "IN_PROGRESS"), st("Backlog", "TODO")])).toBe(true);
  });
});

describe("statusMappings", () => {
  it("maps old statuses by category: to do → Draft, in progress → Technical review, done → Approved", () => {
    const old: StatusRead[] = [
      { id: "10000", name: "To Do", statusCategory: "TODO", statusReference: "a" },
      { id: "3", name: "In Progress", statusCategory: "IN_PROGRESS", statusReference: "b" },
      { id: "10001", name: "Done", statusCategory: "DONE", statusReference: "c" },
    ];
    const moc = MOC_STATUSES.map((s, i) => ({ id: String(200 + i), name: s.name }));
    expect(statusMappings(old, moc)).toEqual([
      { oldStatusId: "10000", newStatusId: "200" },
      { oldStatusId: "3", newStatusId: "201" },
      { oldStatusId: "10001", newStatusId: "203" },
    ]);
  });

  it("refuses when a MOC status is missing on the site", () => {
    expect(() => statusMappings([{ id: "1", name: "Done", statusCategory: "DONE", statusReference: "c" }], [])).toThrow(/Approved/);
  });
});

describe("closeGate (the real engine, fixed clock)", () => {
  const temporary = DEMO_CHANGES.find((d) => d.slot === "change-5")!.change; // E-101 bypass, approved until 2026-12-01
  const permanent = DEMO_CHANGES.find((d) => d.slot === "change-1")!.change; // P-101 260 mm impeller: BLOCK on C2

  it("refuses to close a temporary change past its end, and names both decisions", () => {
    const d = closeGate(checkRaw("MOC-7", temporary, loadPlant(), new Date("2026-12-05T10:00:00Z")));
    expect(d.allowed).toBe(false);
    // No site offset is set, so 2026-12-01 ended at 09:59:59.999Z (UTC+14:00): 4 days and 1 ms ago.
    expect(d.message).toMatch(/^Margin: C4 BLOCK\. E-101: .*5 days overdue\./m);
    expect(d.message).toContain('"Close: temporary change removed"');
    expect(d.message).toContain('"Extend: new review"');
  });

  it("lets a temporary change inside its period close", () => {
    expect(closeGate(checkRaw("MOC-7", temporary, loadPlant(), new Date("2026-11-20T00:00:00Z")))).toEqual({ allowed: true });
  });

  it("refuses to close a refused permanent change when no approval is known (fail closed)", () => {
    const a = checkRaw("MOC-3", permanent, loadPlant(), new Date("2026-12-05T00:00:00Z"));
    expect(a.status).toBe("BLOCK");
    for (const d of [closeGate(a), closeGate(a, { changeEdited: false, plantChanged: false })]) {
      expect(d.allowed).toBe(false);
      expect(d.message).toMatch(/^Margin: no approval of MOC-3 is in the verdict history Close reads, and checked now it is BLOCK: P-101: C2 10\.80 barg/);
      expect(d.message).toContain('"Extend: new review"');
    }
  });

  it("lets an allowed permanent change close when no approval is known", () => {
    const p102 = DEMO_CHANGES.find((d) => d.slot === "change-2")!.change;
    expect(closeGate(checkRaw("MOC-2", p102, loadPlant(), new Date("2026-12-05T00:00:00Z")))).toEqual({ allowed: true });
  });

  describe("an approval that no longer covers the change", () => {
    const p102 = DEMO_CHANGES.find((d) => d.slot === "change-2")!.change; // P-102 260 mm, feeds E-102 at 16 barg
    const at = new Date("2026-12-03T11:00:00Z");
    const plant = loadPlant();
    const imported = plant.map((e) =>
      e.tag === "E-102" ? { ...e, design: { ...e.design, designPressure: { value: 10, unit: "barg", source: "DATASHEET" as const } } } : e,
    );
    const rec = buildRecord({ issueKey: "MOC-2", raw: p102, plant, assessment: checkRaw("MOC-2", p102, plant, at), surface: "validator", actor: {} });

    it("refuses P-102 after E-102 drops from 16 to 10 barg, and names the plant data", () => {
      const now = checkRaw("MOC-2", p102, imported, new Date("2026-12-05T00:00:00Z"));
      const d = closeGate(now, approvalState([rec], changeHash(p102), hashOf(imported)));
      expect(d.allowed).toBe(false);
      expect(d.message).toContain("was approved 2026-12-03 11:00 UTC as NEEDS_MOC, but since then the plant data has changed.");
      expect(d.message).toContain("It must go back through Approve");
    });

    it("names both when the plant data changed and the change was edited", () => {
      const edited = { ...p102, newSpec: { impellerDiameter: { value: 262, unit: "mm" } } };
      const now = checkRaw("MOC-2", edited, imported, new Date("2026-12-05T00:00:00Z"));
      const d = closeGate(now, approvalState([rec], changeHash(edited), hashOf(imported)));
      expect(d.message).toContain("since then the plant data has changed and the change itself was edited.");
    });

    it("lets it close while the approval still covers it", () => {
      const now = checkRaw("MOC-2", p102, plant, new Date("2026-12-05T00:00:00Z"));
      expect(closeGate(now, approvalState([rec], changeHash(p102), hashOf(plant)))).toEqual({ allowed: true });
    });
  });

  it("refuses a temporary change with no end date (fail closed)", () => {
    const d = closeGate(checkRaw("MOC-7", { ...temporary, expiry: undefined }, loadPlant(), new Date("2026-12-05T00:00:00Z")));
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/^Margin: C4 NEEDS_DATA\./);
  });

  it("refuses when there is no change to read (fail closed)", () => {
    const d = closeGate(checkRaw("MOC-9", undefined, loadPlant(), new Date("2026-12-05T00:00:00Z")));
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/cannot be read/);
  });
});
