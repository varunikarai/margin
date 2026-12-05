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
import { ensureMocWorkflow } from "../backend/mocSetup.ts";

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
