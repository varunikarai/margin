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
    calls: [] as { method: string; path: string; body?: unknown; as?: string }[],
    responder: { fn: (_m: string, _p: string, _b?: unknown, _as?: string): unknown => ({}) },
  };
});
const { JiraError, calls } = h;
vi.mock("../backend/jira.ts", () => {
  const call = vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown; as?: string } = {}) => {
    const method = init.method ?? "GET";
    h.calls.push({ method, path: path.value, body: init.body, as: init.as ?? "app" });
    return { status: 200, body: h.responder.fn(method, path.value, init.body, init.as ?? "app") };
  });
  return { JiraError: h.JiraError, jiraJson: call, confluenceJson: call, writeChangeProperty: vi.fn(), readChangeProperty: vi.fn() };
});

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@forge/kvs", () => ({ kvs: { get: vi.fn(async (k: string) => store.get(k)), set: vi.fn(async (k: string, v: unknown) => void store.set(k, v)) } }));

const q = vi.hoisted(() => ({ pushed: [] as unknown[] }));
vi.mock("@forge/events", () => {
  class Queue {
    constructor(readonly params: { key: string }) {}
    async push(event: unknown) {
      q.pushed.push({ key: this.params.key, event });
      return { jobId: "job-7" };
    }
  }
  return { Queue, InvocationError: class {}, InvocationErrorCode: {} };
});

import { notSample, recreateSample, removeSample, sampleStatus } from "../backend/sample.ts";

/** A site where Margin set up project `key` with these items; `issues` says what each item looks like now. */
function site(opts: {
  key?: string;
  marker?: Record<string, unknown> | null;
  demo?: Record<string, string>;
  records?: { items: Record<string, string>; pages?: Record<string, unknown>; spaceKey?: string };
  issues?: Record<string, { project: string; mark?: { slot: string; project: string }; subtasks?: string[]; subtasksAtDelete?: string[] } | null>;
  refuseAppDelete?: boolean;
}) {
  const key = opts.key ?? "MOC";
  const deleted = new Set<string>();
  h.responder.fn = (method, path, _body, as) => {
    if (path === `/rest/api/3/project/${key}` && method === "GET") return { id: "1", key };
    if (path === `/rest/api/3/project/${key}/properties/margin.setup` && method === "GET") {
      if (opts.marker === null) throw new JiraError("missing", 404);
      return { value: { by: "margin", ...opts.marker } };
    }
    if (path === `/rest/api/3/project/${key}/properties/margin.demo` && method === "GET") return { value: opts.demo ?? {} };
    if (path === `/rest/api/3/project/${key}/properties/margin.records` && method === "GET") return { value: opts.records ?? { items: {} } };
    const issue = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)(\?|$)/.exec(path);
    if (issue) {
      const k = issue[1]!;
      const it = opts.issues?.[k];
      if (!it || deleted.has(k)) throw new JiraError("Issue does not exist", 404);
      if (method === "DELETE") {
        if (opts.refuseAppDelete && as === "app") throw new JiraError("no permission", 403);
        // As Jira does: an item with sub-tasks goes only when deleteSubtasks says so.
        if ((it.subtasksAtDelete ?? it.subtasks ?? []).length > 0 && !path.includes("deleteSubtasks=true")) throw new JiraError("The issue has subtasks", 400);
        deleted.add(k);
        return {};
      }
      return { fields: { project: { key: it.project }, subtasks: (it.subtasks ?? []).map((s) => ({ key: s })) }, properties: it.mark ? { "margin.sample": it.mark } : {} };
    }
    return {};
  };
}

const deletes = () => calls.filter((c) => c.method === "DELETE").map((c) => c.path.split("?")[0]!.split("/").pop());

beforeEach(() => {
  calls.length = 0;
  q.pushed.length = 0;
  store.clear();
  delete process.env["MARGIN_PROJECT_KEY"];
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("notSample", () => {
  const item = { slot: "change-1", key: "MOC-3", summary: "" };
  it("allows only an item in the project whose marker names the same slot and project", () => {
    expect(notSample(item, "MOC", { fields: { project: { key: "MOC" } }, properties: { "margin.sample": { slot: "change-1", project: "MOC" } } })).toBeNull();
    expect(notSample(item, "MOC", { fields: { project: { key: "HR" } }, properties: { "margin.sample": { slot: "change-1", project: "MOC" } } })).toMatch(/no longer in MOC/);
    expect(notSample(item, "MOC", { fields: { project: { key: "MOC" } }, properties: {} })).toMatch(/no Margin sample marker/);
    expect(notSample(item, "MOC", { fields: { project: { key: "MOC" } }, properties: { "margin.sample": { slot: "change-2", project: "MOC" } } })).toMatch(/names change-2/);
  });
});

describe("removeSample", () => {
  it("keeps a sample item someone added sub-tasks to, whether they were there before or came while it ran", async () => {
    const mark = (slot: string) => ({ slot, project: "MOC" });
    site({
      demo: { "change-1": "MOC-3", "change-2": "MOC-4", "change-3": "MOC-5" },
      issues: {
        "MOC-3": { project: "MOC", mark: mark("change-1"), subtasks: ["MOC-40", "MOC-41"] },
        "MOC-4": { project: "MOC", mark: mark("change-2"), subtasksAtDelete: ["MOC-42"] },
        "MOC-5": { project: "MOC", mark: mark("change-3") },
      },
    });
    const r = await removeSample("admin-1");
    expect(r.deleted.map((d) => d.key)).toEqual(["MOC-5"]);
    expect(r.kept.map((k) => [k.key, k.reason])).toEqual([
      ["MOC-3", "it has sub-tasks (MOC-40, MOC-41), which would be deleted with it"],
      ["MOC-4", "Jira refused the delete: The issue has subtasks"],
    ]);
  });

  it("deletes setup's marked items, keeps anything else, and remembers the removal", async () => {
    site({
      demo: { "change-1": "MOC-3", "change-2": "MOC-4", "change-3": "MOC-5" },
      records: { items: { "incident-1": "MOC-10" }, pages: { "P-101": { id: "p1", hash: "x" } }, spaceKey: "PLANT" },
      issues: {
        "MOC-3": { project: "MOC", mark: { slot: "change-1", project: "MOC" } },
        // Someone moved it to another project: not ours to delete any more.
        "MOC-4": { project: "HR", mark: { slot: "change-2", project: "MOC" } },
        // MOC-5 was deleted by hand already.
        "MOC-10": { project: "MOC", mark: { slot: "incident-1", project: "MOC" } },
      },
    });
    const r = await removeSample("admin-1", new Date("2026-12-11T10:00:00Z"));
    expect(r.deleted.map((d) => d.key)).toEqual(["MOC-3", "MOC-10"]);
    expect(r.gone.map((d) => d.key)).toEqual(["MOC-5"]);
    expect(r.kept).toEqual([expect.objectContaining({ key: "MOC-4", reason: "it is no longer in MOC" })]);
    expect(deletes()).toEqual(["MOC-3", "MOC-10"]);
    const put = (name: string) => calls.find((c) => c.method === "PUT" && c.path.endsWith(name))?.body;
    expect(put("margin.demo")).toEqual({ "change-2": "MOC-4" });
    expect(put("margin.records")).toEqual({ items: {}, pages: { "P-101": { id: "p1", hash: "x" } }, spaceKey: "PLANT" });
    expect(put("margin.setup")).toMatchObject({ by: "margin", sampleRemoved: "2026-12-11T10:00:00.000Z", removedBy: "admin-1" });
  });

  it("never deletes an item without the sample marker, even one setup recorded", async () => {
    site({ demo: { "change-1": "MOC-3" }, issues: { "MOC-3": { project: "MOC" } } });
    const r = await removeSample("admin-1");
    expect(deletes()).toEqual([]);
    expect(r.kept[0]!.reason).toMatch(/no Margin sample marker/);
  });

  it("refuses a project Margin did not set up, deleting and writing nothing", async () => {
    site({ marker: null, demo: {}, issues: {} });
    // No margin.setup and an empty margin.demo read as "not Margin's" only when margin.demo is absent:
    const before = h.responder.fn;
    h.responder.fn = (m, p, b, a) => {
      if (p.endsWith("/properties/margin.demo")) throw new JiraError("missing", 404);
      return before(m, p, b, a);
    };
    const r = await removeSample("admin-1");
    expect(r.error).toMatch(/MOC was not set up by Margin/);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("deletes as the admin when the project's permission scheme refuses the app", async () => {
    site({ demo: { "change-1": "MOC-3" }, issues: { "MOC-3": { project: "MOC", mark: { slot: "change-1", project: "MOC" } } }, refuseAppDelete: true });
    const r = await removeSample("admin-1");
    expect(r.deleted.map((d) => d.key)).toEqual(["MOC-3"]);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.as)).toEqual(["app", "user"]);
  });

  it("works on the fallback project setup recorded", async () => {
    store.set("margin:project-key", "PMOC");
    site({ key: "PMOC", demo: { "change-1": "PMOC-1" }, issues: { "PMOC-1": { project: "PMOC", mark: { slot: "change-1", project: "PMOC" } } } });
    const r = await removeSample("admin-1");
    expect(r.projectKey).toBe("PMOC");
    expect(deletes()).toEqual(["PMOC-1"]);
  });
});

describe("recreateSample", () => {
  it("clears the removal and queues one setup run led by the admin asking", async () => {
    site({ marker: { createdProject: true, sampleRemoved: "2026-12-11T10:00:00.000Z", removedBy: "admin-1" } });
    expect(await recreateSample("admin-2")).toEqual({ queued: true, jobId: "job-7" });
    expect(calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.setup"))?.body).toEqual({ by: "margin", createdProject: true });
    expect(q.pushed).toEqual([
      { key: "margin-setup", event: { body: { eventType: "margin:recreate-sample", upgraderAccountId: "admin-2" }, concurrency: { key: "margin-setup", limit: 1 } } },
    ]);
  });
});

describe("sampleStatus", () => {
  it("lists the recorded items with their summaries and the last setup run", async () => {
    store.set("margin:setup-status", { at: "t", projectKey: "MOC", notes: [], failed: [] });
    site({ demo: { "change-1": "MOC-3" }, records: { items: { "incident-1": "MOC-10" } } });
    const s = await sampleStatus();
    expect(s).toMatchObject({ projectKey: "MOC", ours: true, setup: { projectKey: "MOC" } });
    expect(s.items.map((i) => i.key)).toEqual(["MOC-3", "MOC-10"]);
    expect(s.items[0]!.summary).toMatch(/P-101: replace impeller 240 mm → 260 mm/);
  });
});
