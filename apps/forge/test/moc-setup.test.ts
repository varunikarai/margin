import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@forge/api", () => ({
  getAppContext: () => ({ appAri: { toString: () => "ari:cloud:ecosystem::app/test-app" } }),
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));

// Only the HTTP boundary is replaced: a small Jira that keeps workflows, statuses and schemes in memory.
const h = vi.hoisted(() => ({
  calls: [] as { method: string; path: string; body?: unknown; accept?: number[] }[],
  responder: { fn: (_m: string, _p: string, _b?: unknown): unknown => ({}) },
}));
vi.mock("../backend/jira.ts", () => ({
  JiraError: class extends Error {},
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown; accept?: number[] } = {}) => {
    const method = init.method ?? "GET";
    h.calls.push({ method, path: path.value, body: init.body, accept: init.accept });
    return { status: 200, body: h.responder.fn(method, path.value, init.body) };
  }),
  writeChangeProperty: vi.fn(),
}));
vi.mock("../backend/records.ts", () => ({ seedRecords: vi.fn() }));

import { MOC_SCHEME_NAME, MOC_STATUSES, MOC_WORKFLOW_NAME, mocCreateBody } from "../backend/core/mocWorkflow.ts";
import type { StatusRead, WfRead } from "../backend/core/workflow.ts";
import { assignMocWorkflow, deps, ensureMocWorkflow } from "../backend/mocSetup.ts";
import { wireValidator } from "../backend/setup.ts";

const project = { id: "10202", key: "MOC", issueTypes: [{ id: "10001", name: "Task", subtask: false }, { id: "10003", name: "Bug", subtask: false }] };
const TEMPLATE = "Software Simplified Workflow for Project MOC";

const templateStatuses: StatusRead[] = [
  { id: "10000", name: "To Do", statusCategory: "TODO", statusReference: "r-todo" },
  { id: "3", name: "In Progress", statusCategory: "IN_PROGRESS", statusReference: "r-prog" },
  { id: "10001", name: "Done", statusCategory: "DONE", statusReference: "r-done" },
];
const templateWf: WfRead = {
  id: "wf-template",
  name: TEMPLATE,
  version: { id: "v", versionNumber: 2 },
  statuses: templateStatuses.map((s) => ({ statusReference: s.statusReference, properties: {} })),
  transitions: [
    { id: "1", name: "Create", type: "INITIAL", toStatusReference: "r-todo" },
    { id: "31", name: "Done", type: "GLOBAL", toStatusReference: "r-done", validators: [] },
  ],
};

/** The MOC workflow as Jira reads it back after the create (ids assigned to statuses). */
function mocRead(): { wf: WfRead; statuses: StatusRead[] } {
  const { body } = mocCreateBody([]);
  const w = body.workflows[0]!;
  return {
    wf: { id: "wf-moc", name: w.name, version: { id: "vm", versionNumber: 1 }, statuses: w.statuses, transitions: w.transitions },
    statuses: body.statuses.map((s, i) => ({ ...s, id: String(10100 + i) })),
  };
}

const APP_RULE = (key: string) => ({ id: `ari:cloud:ecosystem::extension/test-app/env/static/${key}`, ruleKey: "forge:expression-validator", ruleType: "Validator" });

interface Site {
  workflows: Map<string, { wf: WfRead; statuses: StatusRead[] }>;
  siteStatuses: { id: string; name: string; statusCategory: string; scope: { type: string } }[];
  schemes: { id: number; name: string; defaultWorkflow: string; issueTypeMappings: Record<string, string> }[];
  projectScheme: number;
  taskStates: string[];
  forgeRules: ReturnType<typeof APP_RULE>[];
}

function site(over: Partial<Site> = {}): Site {
  const s: Site = {
    workflows: new Map([[TEMPLATE, { wf: templateWf, statuses: templateStatuses }]]),
    siteStatuses: [
      { id: "10001", name: "Done", statusCategory: "DONE", scope: { type: "GLOBAL" } },
      { id: "6", name: "Closed", statusCategory: "DONE", scope: { type: "GLOBAL" } },
    ],
    schemes: [{ id: 10500, name: "MOC: Software Simplified Workflow Scheme", defaultWorkflow: TEMPLATE, issueTypeMappings: {} }],
    projectScheme: 10500,
    taskStates: ["RUNNING", "COMPLETE"],
    forgeRules: [APP_RULE("margin-change-validator"), APP_RULE("margin-close-validator")],
    ...over,
  };
  h.responder.fn = (method, path, body) => {
    const q = (k: string) => new URLSearchParams(path.split("?")[1] ?? "").get(k) ?? "";
    if (path.startsWith("/rest/api/3/workflows/search")) {
      return { values: [...s.workflows.values()].filter((w) => w.wf.name!.includes(q("queryString"))).map((w) => ({ id: w.wf.id, name: w.wf.name })) };
    }
    if (path.startsWith("/rest/api/3/statuses/search")) {
      return { values: s.siteStatuses.filter((x) => x.name.toLowerCase().includes(q("searchString").toLowerCase())) };
    }
    if (path === "/rest/api/3/workflows/create" && method === "POST") {
      s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
      return { workflows: [{ id: "wf-moc", name: MOC_WORKFLOW_NAME }] };
    }
    if (path === "/rest/api/3/workflows" && method === "POST") {
      const names = (body as { workflowNames: string[] }).workflowNames;
      const found = names.map((n) => s.workflows.get(n)).filter((x) => x !== undefined);
      return { workflows: found.map((f) => f.wf), statuses: found.flatMap((f) => f.statuses) };
    }
    if (path.startsWith("/rest/api/3/workflowscheme/project?")) {
      const sch = s.schemes.find((x) => x.id === s.projectScheme)!;
      return { values: [{ projectIds: [project.id], workflowScheme: sch }] };
    }
    if (path.startsWith("/rest/api/3/workflowscheme?")) return { values: s.schemes, isLast: true };
    if (path === "/rest/api/3/workflowscheme" && method === "POST") {
      const created = { id: 10600, ...(body as Omit<Site["schemes"][number], "id">) };
      s.schemes.push(created);
      return created;
    }
    if (path === "/rest/api/3/workflowscheme/project/switch") return { id: "task-1", status: s.taskStates.shift() };
    if (path === "/rest/api/3/task/task-1") return { status: s.taskStates.shift(), message: "status mapping missing" };
    if (path.startsWith("/rest/api/3/workflowscheme/project")) return { values: [] };
    if (path.startsWith("/rest/api/3/workflows/capabilities")) return { forgeRules: s.forgeRules };
    return {};
  };
  return s;
}

const posts = (p: string) => h.calls.filter((c) => c.method === "POST" && c.path === p);

beforeEach(() => {
  h.calls.length = 0;
  deps.sleep = async () => {};
  deps.now = () => 0;
});

describe("ensureMocWorkflow", () => {
  it("creates the global workflow, reusing a site status that already has our name", async () => {
    site();
    const lines = await ensureMocWorkflow();
    const create = posts("/rest/api/3/workflows/create");
    expect(create).toHaveLength(1);
    const body = create[0]!.body as ReturnType<typeof mocCreateBody>["body"];
    expect(body.scope).toEqual({ type: "GLOBAL" });
    expect(body.statuses.find((s) => s.name === "Closed")).toMatchObject({ id: "6", statusCategory: "DONE" });
    expect(body.statuses.filter((s) => s.id === undefined).map((s) => s.name)).toEqual(MOC_STATUSES.filter((s) => s.name !== "Closed").map((s) => s.name));
    expect(lines.at(-1)).toMatch(/created \(id wf-moc\) with 7 statuses, reusing Closed/);
  });

  it("reuses the workflow on a re-run and creates nothing", async () => {
    const s = site();
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    expect(await ensureMocWorkflow()).toEqual([`${MOC_WORKFLOW_NAME}: exists, reused`]);
    expect(posts("/rest/api/3/workflows/create")).toHaveLength(0);
    expect(h.calls.some((c) => c.path.startsWith("/rest/api/3/statuses"))).toBe(false);
  });
});

describe("assignMocWorkflow", () => {
  it("moves the template project's change type onto the MOC workflow, keeping every other type's workflow", async () => {
    const s = site();
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    s.schemes[0]!.issueTypeMappings = { "10003": TEMPLATE };
    const lines = await assignMocWorkflow(project, "10001");

    const created = posts("/rest/api/3/workflowscheme");
    expect(created).toHaveLength(1);
    expect(created[0]!.body).toMatchObject({
      name: MOC_SCHEME_NAME,
      defaultWorkflow: TEMPLATE,
      issueTypeMappings: { "10003": TEMPLATE, "10001": MOC_WORKFLOW_NAME },
    });
    const sw = posts("/rest/api/3/workflowscheme/project/switch");
    expect(sw).toHaveLength(1);
    expect(sw[0]!.accept).toEqual([303]);
    // To Do → Draft (10100), In Progress → Technical review (10101), Done → Approved (10103).
    expect(sw[0]!.body).toEqual({
      projectId: "10202",
      targetSchemeId: "10600",
      mappingsByIssueTypeOverride: [
        {
          issueTypeId: "10001",
          statusMappings: [
            { oldStatusId: "10000", newStatusId: "10100" },
            { oldStatusId: "3", newStatusId: "10101" },
            { oldStatusId: "10001", newStatusId: "10103" },
          ],
        },
      ],
    });
    expect(lines).toEqual([`${MOC_SCHEME_NAME}: created (id 10600)`, "project MOC: switch complete (task task-1)"]);
  });

  it("does nothing when the project is already on the MOC scheme", async () => {
    const s = site();
    s.schemes.push({ id: 10600, name: MOC_SCHEME_NAME, defaultWorkflow: TEMPLATE, issueTypeMappings: { "10001": MOC_WORKFLOW_NAME } });
    s.projectScheme = 10600;
    expect(await assignMocWorkflow(project, "10001")).toEqual([`project MOC already uses ${MOC_SCHEME_NAME}`]);
    expect(h.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("leaves a project whose workflow someone has shaped exactly as it is", async () => {
    const s = site();
    const shaped = { ...templateStatuses[1]!, name: "Awaiting sign-off" };
    s.workflows.set(TEMPLATE, { wf: templateWf, statuses: [templateStatuses[0]!, shaped, templateStatuses[2]!] });
    const lines = await assignMocWorkflow(project, "10001");
    expect(lines[0]).toMatch(/has its own workflow .*Awaiting sign-off.*left as it is/);
    expect(posts("/rest/api/3/workflowscheme")).toHaveLength(0);
    expect(posts("/rest/api/3/workflowscheme/project/switch")).toHaveLength(0);
  });

  it("reuses the MOC scheme from an earlier run that did not finish the switch", async () => {
    const s = site();
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    s.schemes.push({ id: 10600, name: MOC_SCHEME_NAME, defaultWorkflow: TEMPLATE, issueTypeMappings: { "10001": MOC_WORKFLOW_NAME } });
    const lines = await assignMocWorkflow(project, "10001");
    expect(posts("/rest/api/3/workflowscheme")).toHaveLength(0);
    expect(posts("/rest/api/3/workflowscheme/project/switch")).toHaveLength(1);
    expect(lines[0]).toBe(`${MOC_SCHEME_NAME}: exists (id 10600), reused`);
  });

  it("says so when Jira's switch fails, with Jira's message", async () => {
    const s = site({ taskStates: ["RUNNING", "FAILED"] });
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    await expect(assignMocWorkflow(project, "10001")).rejects.toThrow(/switch FAILED \(task task-1\): status mapping missing/);
  });

  it("stops waiting after a bounded number of polls and leaves the switch to Jira", async () => {
    const s = site({ taskStates: Array(20).fill("RUNNING") });
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    const lines = await assignMocWorkflow(project, "10001");
    expect(lines.at(-1)).toMatch(/still running \(task task-1, RUNNING\)/);
    expect(h.calls.filter((c) => c.path === "/rest/api/3/task/task-1")).toHaveLength(8);
  });
});

describe("assignMocWorkflow inside the function's time limit", () => {
  it("stops waiting before the deadline and leaves the switch to Jira (the dev site timed out at 25 s)", async () => {
    const s = site({ taskStates: Array(20).fill("RUNNING") });
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    let t = 10_000;
    deps.now = () => t;
    deps.sleep = async (ms) => {
      t += ms;
    };
    const lines = await assignMocWorkflow(project, "10001", 14_000);
    expect(lines.at(-1)).toMatch(/still running \(task task-1, RUNNING\)/);
    // 10.0 s → polls at 11.5 and 13.0 s; a third wait would end at 14.5 s, past the deadline.
    expect(h.calls.filter((c) => c.path === "/rest/api/3/task/task-1")).toHaveLength(2);
    expect(t).toBeLessThanOrEqual(14_000);
  });
});

describe("wireValidator on the MOC workflow", () => {
  it("puts the design-limit check on Approve and the close check on Close, nowhere else", async () => {
    const s = site();
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    const report = await wireValidator(project, [MOC_WORKFLOW_NAME]);
    const updates = posts("/rest/api/3/workflows/update");
    const moc = updates.map((u) => (u.body as { workflows: { id: string; transitions: { name: string; validators?: { parameters: { key: string } }[] }[] }[] }).workflows[0]!).find((w) => w.id === "wf-moc")!;
    const gated = moc.transitions.filter((t) => (t.validators ?? []).length > 0).map((t) => [t.name, t.validators!.map((v) => v.parameters.key.split("/").pop())]);
    expect(gated).toEqual([
      ["Approve", ["margin-change-validator"]],
      ["Close", ["margin-close-validator"]],
    ]);
    expect(report).toContain(`${MOC_WORKFLOW_NAME}: validator attached to Approve, Close`);
    // The template workflow still gets the design-limit check on its transition into Done.
    expect(report).toContain(`${TEMPLATE}: validator attached to Done`);
  });

  it("still places the approval check when Jira does not offer the close check, and says so", async () => {
    const s = site({ forgeRules: [APP_RULE("margin-change-validator")] });
    s.workflows.set(MOC_WORKFLOW_NAME, mocRead());
    const report = await wireValidator(project, [MOC_WORKFLOW_NAME]);
    expect(report).toContain(`${MOC_WORKFLOW_NAME}: Margin close check not offered by Jira for this workflow`);
    expect(report).toContain(`${MOC_WORKFLOW_NAME}: validator attached to Approve`);
  });
});
