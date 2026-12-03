import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@forge/api", () => ({
  getAppContext: () => ({ appAri: { toString: () => "ari:cloud:ecosystem::app/test-app" } }),
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));

const h = vi.hoisted(() => {
  class JiraError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  return {
    JiraError,
    calls: [] as { method: string; path: string; body?: unknown }[],
    responder: { fn: (_m: string, _p: string, _b?: unknown): unknown => ({}) },
  };
});
const { JiraError, calls } = h;
vi.mock("../backend/jira.ts", () => ({
  JiraError: h.JiraError,
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown } = {}) => {
    const method = init.method ?? "GET";
    h.calls.push({ method, path: path.value, body: init.body });
    return { status: 200, body: h.responder.fn(method, path.value, init.body) };
  }),
  writeChangeProperty: vi.fn(async (key: string, value: unknown) => {
    h.calls.push({ method: "PUT", path: `property ${key}`, body: value });
  }),
}));

import { seedDemoChanges } from "../backend/setup.ts";

const project = { id: "10202", key: "MOC", issueTypes: [{ id: "1", name: "Sub-task", subtask: true }, { id: "2", name: "Task", subtask: false }] };

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("seedDemoChanges", () => {
  it("creates every demo item on a first install and records them on the project", async () => {
    let n = 3;
    h.responder.fn = (method, path) => {
      if (path.endsWith("/properties/margin.demo") && method === "GET") throw new JiraError("missing", 404);
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      return {};
    };
    const keys = await seedDemoChanges(project);
    expect(keys).toEqual({ "change-1": "MOC-3", "change-2": "MOC-4", "change-3": "MOC-5", "change-4": "MOC-6", "change-5": "MOC-7", "change-6": "MOC-8" });
    const created = calls.filter((c) => c.path === "/rest/api/3/issue");
    expect(created).toHaveLength(6);
    expect((created[0]!.body as { fields: { issuetype: { id: string } } }).fields.issuetype.id).toBe("2");
    expect(calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.demo"))?.body).toEqual(keys);
    expect(calls.filter((c) => c.path.startsWith("property"))).toHaveLength(6);
  });

  it("reuses the recorded items on a reinstall, recreates a deleted one and adds new slots", async () => {
    let n = 20;
    h.responder.fn = (method, path) => {
      if (path.endsWith("/properties/margin.demo") && method === "GET") return { value: { "change-1": "MOC-3", "change-2": "MOC-4" } };
      if (path.startsWith("/rest/api/3/issue/MOC-4")) throw new JiraError("gone", 404);
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      return {};
    };
    const keys = await seedDemoChanges(project);
    // change-1 reused, change-2 (deleted) recreated, change-3..6 (new slots) created.
    expect(keys["change-1"]).toBe("MOC-3");
    expect(keys["change-2"]).toBe("MOC-20");
    expect(Object.keys(keys)).toHaveLength(6);
    expect(calls.filter((c) => c.path === "/rest/api/3/issue")).toHaveLength(5);
  });

  it("rewrites the change on every run so an upgrade restores the demo inputs", async () => {
    h.responder.fn = (method, path) => (path.endsWith("margin.demo") && method === "GET" ? { value: { "change-1": "MOC-3", "change-2": "MOC-4" } } : {});
    await seedDemoChanges(project);
    const writes = calls.filter((c) => c.path.startsWith("property"));
    expect(writes.map((w) => (w.body as { assetTag: string }).assetTag)).toEqual(["P-101", "P-102", "P-101", "P-101", "E-101", "P-101"]);
  });

  it("refuses a project with only sub-task types", async () => {
    h.responder.fn = () => ({});
    await expect(seedDemoChanges({ ...project, issueTypes: [project.issueTypes[0]!] })).rejects.toThrow(/no standard work type/);
  });
});
