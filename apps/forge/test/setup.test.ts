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

const q = vi.hoisted(() => ({
  pushed: [] as { key: string; event: unknown }[],
  refuse: false,
}));
vi.mock("@forge/events", () => {
  class InvocationError {
    constructor(readonly retryOptions: { retryAfter: number; retryReason: string; retryData?: unknown }) {}
  }
  class Queue {
    constructor(readonly params: { key: string }) {}
    async push(event: unknown) {
      if (q.refuse) throw new Error("queue unavailable");
      q.pushed.push({ key: this.params.key, event });
      return { jobId: "job-1" };
    }
  }
  return { Queue, InvocationError, InvocationErrorCode: { FUNCTION_RETRY_REQUEST: "FUNCTION_RETRY_REQUEST" } };
});

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@forge/kvs", () => ({
  kvs: {
    get: vi.fn(async (k: string) => store.get(k)),
    set: vi.fn(async (k: string, v: unknown) => void store.set(k, v)),
  },
}));

// The MOC workflow steps have their own tests (moc-setup.test.ts); here they run for real unless a test stubs them.
const moc = vi.hoisted(() => ({ stub: false }));
vi.mock("../backend/mocSetup.ts", async (importActual) => {
  const real = await importActual<typeof import("../backend/mocSetup.ts")>();
  return {
    ...real,
    ensureMocWorkflow: vi.fn(async () => (moc.stub ? ["MOC workflow found"] : real.ensureMocWorkflow())),
    assignMocWorkflow: vi.fn(async (...a: Parameters<typeof real.assignMocWorkflow>) => (moc.stub ? ["project MOC: on the MOC workflow"] : real.assignMocWorkflow(...a))),
  };
});

// The plant records have their own tests (records.test.ts); here only that setup hands them the demo keys.
const seedRecords = vi.hoisted(() => vi.fn(async (_p: unknown, _k: unknown) => {}));
vi.mock("../backend/records.ts", () => ({ seedRecords }));
vi.mock("../backend/clock.ts", () => ({ runClock: vi.fn(async () => undefined) }));

import { CONSUMER_LIMITS, SETUP_RETRIES, TRIGGER_LIMITS, consume, isConfluenceInstall, run, runSetup, seedDemoChanges } from "../backend/setup.ts";

const project = { id: "10202", key: "MOC", issueTypes: [{ id: "1", name: "Sub-task", subtask: true }, { id: "2", name: "Task", subtask: false }] };

beforeEach(() => {
  calls.length = 0;
  store.clear();
  delete process.env["MARGIN_PROJECT_KEY"];
  q.pushed.length = 0;
  q.refuse = false;
  moc.stub = false;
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
    expect(keys).toEqual({ "change-1": "MOC-3", "change-2": "MOC-4", "change-3": "MOC-5", "change-4": "MOC-6", "change-5": "MOC-7", "change-6": "MOC-8", "change-7": "MOC-9", "change-8": "MOC-10" });
    const created = calls.filter((c) => c.path === "/rest/api/3/issue");
    expect(created).toHaveLength(8);
    expect((created[0]!.body as { fields: { issuetype: { id: string } } }).fields.issuetype.id).toBe("2");
    expect(calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.demo"))?.body).toEqual(keys);
    expect(calls.filter((c) => c.path.startsWith("property"))).toHaveLength(8);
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
    // change-1 reused, change-2 (deleted) recreated, change-3..8 (new slots) created.
    expect(keys["change-1"]).toBe("MOC-3");
    expect(keys["change-2"]).toBe("MOC-20");
    expect(Object.keys(keys)).toHaveLength(8);
    expect(calls.filter((c) => c.path === "/rest/api/3/issue")).toHaveLength(7);
  });

  it("rewrites the change on every run so an upgrade restores the demo inputs", async () => {
    h.responder.fn = (method, path) => (path.endsWith("margin.demo") && method === "GET" ? { value: { "change-1": "MOC-3", "change-2": "MOC-4" } } : {});
    await seedDemoChanges(project);
    const writes = calls.filter((c) => c.path.startsWith("property"));
    expect(writes.map((w) => (w.body as { assetTag: string }).assetTag)).toEqual(["P-101", "P-102", "P-101", "P-101", "E-101", "P-101", "L-101", "P-101"]);
  });

  it("refuses a project with only sub-task types", async () => {
    h.responder.fn = () => ({});
    await expect(seedDemoChanges({ ...project, issueTypes: [project.issueTypes[0]!] })).rejects.toThrow(/no standard work type/);
  });
});

describe("setup on a site with no MOC project", () => {
  const created = { id: "10300", key: "MOC" };
  const full = { ...created, issueTypes: project.issueTypes };

  /** Jira as it looks on a cold site: no MOC until the app creates it. */
  function coldSite(opts: { refuseSoftware?: boolean; refuseAll?: boolean; takenNames?: string[] } = {}) {
    let exists = false;
    let n = 1;
    h.responder.fn = (method, path, body) => {
      if (path === "/rest/api/3/project/MOC" && method === "GET") {
        if (!exists) throw new JiraError("No project could be found with key 'MOC'.", 404);
        return full;
      }
      if (path === "/rest/api/3/project" && method === "POST") {
        const { projectTypeKey: type, name } = body as { projectTypeKey: string; name: string };
        if (opts.takenNames?.includes(name)) {
          throw new JiraError(`POST /rest/api/3/project → HTTP 400: {"errors":{"projectName":"A project with that name already exists."}}`, 400);
        }
        if (opts.refuseAll || (opts.refuseSoftware && type === "software")) throw new JiraError(`${type} refused`, 400);
        exists = true;
        return created;
      }
      if (path.endsWith("/properties/margin.demo") && method === "GET") throw new JiraError("missing", 404);
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      if (path.startsWith("/rest/api/3/workflowscheme/project")) return { values: [] };
      return {};
    };
  }

  const projectPosts = () => calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/project");
  const issuePosts = () => calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue");

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("creates a company-managed MOC project led by the installing admin, then seeds it and wires the validator", async () => {
    coldSite();
    await runSetup({ eventType: "avi:forge:installed:app", installerAccountId: "admin-1" });
    expect(projectPosts()).toHaveLength(1);
    expect(projectPosts()[0]!.body).toMatchObject({
      key: "MOC",
      name: "Plant Changes",
      leadAccountId: "admin-1",
      projectTypeKey: "software",
      projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic",
    });
    expect(issuePosts()).toHaveLength(8);
    expect(seedRecords).toHaveBeenLastCalledWith(expect.objectContaining({ key: "MOC" }), expect.objectContaining({ "change-1": "MOC-1" }));
    expect((issuePosts()[0]!.body as { fields: { project: { id: string } } }).fields.project.id).toBe("10300");
    expect(calls.some((c) => c.path === "/rest/api/3/workflowscheme/project?projectId=10300")).toBe(true);
  });

  it("uses the upgrading admin as lead on an upgrade", async () => {
    coldSite();
    await runSetup({ eventType: "avi:forge:upgraded:app", upgraderAccountId: "admin-2" });
    expect(projectPosts()[0]!.body).toMatchObject({ leadAccountId: "admin-2" });
  });

  it("falls back to a company-managed business project when Jira refuses the software template", async () => {
    coldSite({ refuseSoftware: true });
    await runSetup({ installerAccountId: "admin-1" });
    expect(projectPosts().map((c) => (c.body as { projectTypeKey: string }).projectTypeKey)).toEqual(["software", "business"]);
    expect(projectPosts()[1]!.body).toMatchObject({
      projectTemplateKey: "com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking",
    });
    expect(issuePosts()).toHaveLength(8);
  });

  it("adds the key to the name when another project already has the name (found by hand on the dev site)", async () => {
    coldSite({ takenNames: ["Plant Changes"] });
    await runSetup({ installerAccountId: "admin-1" });
    expect(projectPosts().map((c) => [(c.body as { name: string }).name, (c.body as { projectTypeKey: string }).projectTypeKey])).toEqual([
      ["Plant Changes", "software"],
      ["Plant Changes (MOC)", "software"],
    ]);
    expect(issuePosts()).toHaveLength(8);
  });

  it("stops with a message naming the manual step when Jira refuses every template", async () => {
    coldSite({ refuseAll: true });
    await runSetup({ installerAccountId: "admin-1" });
    expect(issuePosts()).toHaveLength(0);
    const said = vi.mocked(console.error).mock.calls.flat().join("\n");
    expect(said).toMatch(/could not create project MOC/);
    expect(said).toMatch(/INSTALL\.md/);
  });

  it("does not guess a lead: with no admin in the event it creates nothing and says what to do", async () => {
    coldSite();
    await runSetup({ eventType: "avi:forge:installed:app" });
    expect(projectPosts()).toHaveLength(0);
    expect(issuePosts()).toHaveLength(0);
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toMatch(/no admin account.*INSTALL\.md/);
  });

  it("never creates a second project or second demo items on a reinstall", async () => {
    coldSite();
    await runSetup({ installerAccountId: "admin-1" });
    const firstKeys = calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.demo"))?.body;
    // The project and the margin.demo property survive an uninstall; reinstall.
    const before = h.responder.fn;
    h.responder.fn = (method, path, body) =>
      path.endsWith("/properties/margin.demo") && method === "GET" ? { value: firstKeys } : before(method, path, body);
    calls.length = 0;
    await runSetup({ installerAccountId: "admin-1" });
    expect(projectPosts()).toHaveLength(0);
    expect(issuePosts()).toHaveLength(0);
    expect(calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.demo"))?.body).toEqual(firstKeys);
  });

  it("does not try to create the project when Jira fails for another reason", async () => {
    h.responder.fn = (method, path) => {
      if (path === "/rest/api/3/project/MOC") throw new JiraError("server error", 500);
      return {};
    };
    await runSetup({ installerAccountId: "admin-1" });
    expect(projectPosts()).toHaveLength(0);
    expect(issuePosts()).toHaveLength(0);
  });
});

describe("one setup per site", () => {
  it("leaves the Confluence installation's event to the Jira one", async () => {
    h.responder.fn = () => ({});
    const context = { installContext: "ari:cloud:confluence::site/00000000" };
    expect(isConfluenceInstall(context)).toBe(true);
    await run({ eventType: "avi:forge:upgraded:app", upgraderAccountId: "admin-1" }, context);
    expect(calls).toHaveLength(0);
    expect(q.pushed).toHaveLength(0);
    expect(isConfluenceInstall({ installContext: "ari:cloud:jira::site/00000000" })).toBe(false);
    expect(isConfluenceInstall(undefined)).toBe(false);
  });
});

describe("the trigger queues the setup; the consumer does it", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("the trigger only queues one job, one at a time, with the admin from the event, and calls Jira not at all", async () => {
    h.responder.fn = () => ({});
    await run({ eventType: "avi:forge:installed:app", installerAccountId: "admin-1", context: { cloudId: "x" } }, { installContext: "ari:cloud:jira::site/1" });
    expect(calls).toHaveLength(0);
    expect(q.pushed).toEqual([
      {
        key: "margin-setup",
        event: { body: { eventType: "avi:forge:installed:app", installerAccountId: "admin-1" }, concurrency: { key: "margin-setup", limit: 1 } },
      },
    ]);
  });

  it("runs the setup in the trigger when the queue refuses the job", async () => {
    q.refuse = true;
    h.responder.fn = (method, path) => {
      if (path === "/rest/api/3/project/MOC") return project;
      if (path.endsWith("/properties/margin.demo") && method === "GET") return { value: {} };
      if (path === "/rest/api/3/issue" && method === "POST") return { key: "MOC-1" };
      if (path.startsWith("/rest/api/3/workflowscheme/project")) return { values: [] };
      return {};
    };
    await run({ eventType: "avi:forge:installed:app", installerAccountId: "admin-1" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue")).toHaveLength(8);
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toMatch(/could not queue/);
  });

  function healthySite() {
    moc.stub = true;
    let n = 1;
    h.responder.fn = (method, path) => {
      if (path === "/rest/api/3/project/MOC") return project;
      if (path === "/rest/api/3/project/MOC/properties/margin.setup" && method === "GET") return { value: { by: "margin", createdProject: true } };
      if (path.endsWith("/properties/margin.demo") && method === "GET") throw new JiraError("missing", 404);
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      if (path.startsWith("/rest/api/3/workflowscheme/project")) return { values: [{ workflowScheme: { defaultWorkflow: "W" } }] };
      if (path === "/rest/api/3/workflows" && method === "POST") return { workflows: [], statuses: [] };
      return {};
    };
  }

  it("the consumer seeds the demo from the queued body and asks for no retry when every step worked", async () => {
    healthySite();
    const out = await consume({ queueName: "margin-setup", jobId: "job-1", eventId: "e1", body: { eventType: "avi:forge:installed:app", installerAccountId: "admin-1" } });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue")).toHaveLength(8);
    expect(seedRecords).toHaveBeenLastCalledWith(expect.objectContaining({ key: "MOC" }), expect.objectContaining({ "change-1": "MOC-1" }));
    expect(out).toBeUndefined();
  });

  it("the consumer asks Forge to retry a minute later when a step failed, and stops after the last retry", async () => {
    h.responder.fn = (_m, path) => {
      if (path === "/rest/api/3/project/MOC") throw new JiraError("server error", 500);
      return {};
    };
    const first = (await consume({ queueName: "margin-setup", jobId: "job-1", eventId: "e1", body: {} })) as { retryOptions: { retryAfter: number; retryData: unknown } };
    expect(first.retryOptions).toMatchObject({ retryAfter: 60, retryReason: "FUNCTION_RETRY_REQUEST", retryData: { failed: ["project"] } });
    const last = await consume({
      queueName: "margin-setup",
      jobId: "job-1",
      eventId: "e1",
      body: {},
      retryContext: { retryCount: SETUP_RETRIES, retryReason: "FUNCTION_RETRY_REQUEST", retryData: {} },
    });
    expect(last).toBeUndefined();
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toMatch(/giving up after 4 attempts/);
  });

  it("gives the scheme switch most of the consumer's 300 s, and keeps the trigger fallback inside 25 s", () => {
    expect(CONSUMER_LIMITS.budgetMs).toBeLessThan(300_000);
    expect(CONSUMER_LIMITS.budgetMs).toBeGreaterThan(TRIGGER_LIMITS.budgetMs);
    expect(TRIGGER_LIMITS.budgetMs).toBeLessThan(25_000);
  });
});

describe("setup on a busy site (a demo site with projects before Margin)", () => {
  const types = project.issueTypes;
  /**
   * `projects`: key → name of projects that exist and are not Margin's.
   * `margin`: keys whose project carries Margin's marker. `refused`: keys Jira
   * refuses on create (a project the app cannot see, or one in the trash).
   */
  function busySite(opts: { projects?: Record<string, string>; margin?: string[]; refused?: string[]; marker?: Record<string, unknown> } = {}) {
    const created = new Set<string>();
    let id = 500;
    let n = 1;
    const ids: Record<string, string> = {};
    h.responder.fn = (method, path, body) => {
      const p = /^\/rest\/api\/3\/project\/([A-Z0-9_]+)$/.exec(path);
      if (p && method === "GET") {
        const key = p[1]!;
        if (opts.projects?.[key] !== undefined || opts.margin?.includes(key) || created.has(key)) {
          ids[key] ??= String(id++);
          return { id: ids[key], key, name: opts.projects?.[key] ?? "Plant Changes", issueTypes: types };
        }
        throw new JiraError(`No project could be found with key '${key}'.`, 404);
      }
      const prop = /^\/rest\/api\/3\/project\/([A-Z0-9_]+)\/properties\/(margin\.[a-z]+)$/.exec(path);
      if (prop && method === "GET") {
        const [, key, name] = prop;
        if (name === "margin.setup" && (opts.margin?.includes(key!) || created.has(key!))) return { value: { by: "margin", ...opts.marker } };
        throw new JiraError("missing", 404);
      }
      if (path === "/rest/api/3/project" && method === "POST") {
        const key = (body as { key: string }).key;
        if (opts.refused?.includes(key)) throw new JiraError(`POST /rest/api/3/project → HTTP 400: {"errors":{"projectKey":"Project '${key}' uses this project key."}}`, 400);
        created.add(key);
        return { id: 1, key };
      }
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `X-${n++}` };
      if (path.startsWith("/rest/api/3/workflowscheme/project")) return { values: [{ workflowScheme: { defaultWorkflow: "W" } }] };
      if (path === "/rest/api/3/workflows" && method === "POST") return { workflows: [], statuses: [] };
      return {};
    };
    return { ids };
  }

  const writesTo = (key: string, id: string) =>
    calls.filter(
      (c) =>
        c.method !== "GET" &&
        (c.path.startsWith(`/rest/api/3/project/${key}/`) ||
          (c.path === "/rest/api/3/issue" && (c.body as { fields: { project: { id: string } } }).fields.project.id === id)),
    );

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    moc.stub = true;
  });

  it("passes over another team's MOC project, writes nothing to it, and sets up in PMOC", async () => {
    const site = busySite({ projects: { MOC: "Mobile Ops Center" } });
    await runSetup({ installerAccountId: "admin-1" });
    const posts = calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/project");
    expect(posts.map((c) => (c.body as { key: string }).key)).toEqual(["PMOC"]);
    expect(writesTo("MOC", site.ids["MOC"]!)).toEqual([]);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue")).toHaveLength(8);
    expect(seedRecords).toHaveBeenLastCalledWith(expect.objectContaining({ key: "PMOC" }), expect.anything());
    expect(store.get("margin:project-key")).toBe("PMOC");
    expect(calls.find((c) => c.method === "PUT" && c.path === "/rest/api/3/project/PMOC/properties/margin.setup")?.body).toMatchObject({
      by: "margin",
      createdProject: true,
    });
    const status = store.get("margin:setup-status") as { projectKey: string; notes: string[]; failed: string[] };
    expect(status.projectKey).toBe("PMOC");
    expect(status.failed).toEqual([]);
    expect(status.notes.join("\n")).toMatch(/MOC belongs to another project \("Mobile Ops Center"\)/);
  });

  it("never wires the validator into the other team's workflows", async () => {
    const site = busySite({ projects: { MOC: "Mobile Ops Center" } });
    await runSetup({ installerAccountId: "admin-1" });
    expect(calls.some((c) => c.path.includes(`projectId=${site.ids["MOC"]}`))).toBe(false);
  });

  it("moves on when Jira refuses a free-looking key (a project the app cannot see, or one in the trash)", async () => {
    busySite({ refused: ["MOC"] });
    await runSetup({ installerAccountId: "admin-1" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/project").map((c) => (c.body as { key: string }).key)).toEqual(["MOC", "PMOC"]);
    expect(store.get("margin:project-key")).toBe("PMOC");
  });

  it("reuses Margin's own project at a fallback key on a reinstall, creating nothing", async () => {
    busySite({ projects: { MOC: "Mobile Ops Center" }, margin: ["PMOC"] });
    await runSetup({ installerAccountId: "admin-1" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/project")).toHaveLength(0);
    expect(store.get("margin:project-key")).toBe("PMOC");
  });

  it("stops with a plain message when every candidate key is taken", async () => {
    busySite({ projects: { MOC: "A", PMOC: "B", MGNMOC: "C", MARGINMOC: "D" } });
    const failed = await runSetup({ installerAccountId: "admin-1" });
    expect(failed).toEqual(["project"]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toMatch(/no project key Margin may use.*MARGIN_PROJECT_KEY/);
  });

  it("uses a project named in MARGIN_PROJECT_KEY as it is, even without Margin's marker", async () => {
    busySite({ projects: { OPS: "Operations" } });
    process.env["MARGIN_PROJECT_KEY"] = "OPS";
    await runSetup({ installerAccountId: "admin-1" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/project")).toHaveLength(0);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue")).toHaveLength(8);
    expect(store.get("margin:project-key")).toBe("OPS");
  });

  it("marks every sample item it seeds, so removal can tell them from anyone else's", async () => {
    busySite();
    await runSetup({ installerAccountId: "admin-1" });
    const marks = calls.filter((c) => c.method === "PUT" && c.path.endsWith("/properties/margin.sample"));
    expect(marks).toHaveLength(8);
    expect(marks[0]).toMatchObject({ path: "/rest/api/3/issue/X-1/properties/margin.sample", body: { slot: "change-1", project: "MOC" } });
  });

  it("seeds no sample after it was removed, and keeps the removal on the marker", async () => {
    busySite({ margin: ["MOC"], marker: { sampleRemoved: "2026-12-11T10:00:00.000Z" } });
    await runSetup({ upgraderAccountId: "admin-1" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/rest/api/3/issue")).toHaveLength(0);
    expect(calls.find((c) => c.method === "PUT" && c.path.endsWith("margin.setup"))?.body).toMatchObject({ sampleRemoved: "2026-12-11T10:00:00.000Z" });
    expect((store.get("margin:setup-status") as { notes: string[] }).notes.join("\n")).toMatch(/Re-create sample data/);
  });
});
