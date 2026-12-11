import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@forge/api", () => ({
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
    calls: [] as { api: "jira" | "confluence"; method: string; path: string; body?: unknown }[],
    responder: { fn: (_a: string, _m: string, _p: string, _b?: unknown): unknown => ({}) },
  };
});
const { JiraError, calls } = h;
vi.mock("../backend/jira.ts", () => {
  const call = (a: "jira" | "confluence") =>
    vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown } = {}) => {
      const method = init.method ?? "GET";
      h.calls.push({ api: a, method, path: path.value, body: init.body });
      return { status: 200, body: h.responder.fn(a, method, path.value, init.body) };
    });
  return { JiraError: h.JiraError, jiraJson: call("jira"), confluenceJson: call("confluence") };
});

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@forge/kvs", () => ({ kvs: { get: vi.fn(async (k: string) => store.get(k)), set: vi.fn(async (k: string, v: unknown) => void store.set(k, v)) } }));

import { DEMO_INCIDENTS, DEMO_LINKS, datasheetBody, datasheetTitle, slotsForTag } from "../backend/core/records.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { hashOf } from "../backend/core/history.ts";
import { type RecordsState, findOrCreateSpace, linkDatasheet, seedDatasheets, seedIncidents, seedLinks, seedRecords, upsertPage } from "../backend/records.ts";

const project = { id: "10202", key: "MOC", issueTypes: [{ id: "1", name: "Task", subtask: false }, { id: "2", name: "Bug", subtask: false }] };
const changeKeys = { "change-1": "MOC-13", "change-2": "MOC-14", "change-3": "MOC-15", "change-4": "MOC-16", "change-5": "MOC-17", "change-6": "MOC-18" };
const p101 = loadPlant().find((e) => e.tag === "P-101")!;

beforeEach(() => {
  calls.length = 0;
  store.clear();
  delete process.env["MARGIN_CONFLUENCE_SPACE"];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("record data", () => {
  it("links only slots that exist and every link joins two different items", () => {
    const slots = new Set([...Object.keys(changeKeys), ...DEMO_INCIDENTS.map((i) => i.slot)]);
    for (const l of DEMO_LINKS) {
      expect(slots.has(l.from) && slots.has(l.to)).toBe(true);
      expect(l.from).not.toBe(l.to);
    }
  });

  it("names the equipment of every incident in its summary", () => {
    for (const i of DEMO_INCIDENTS) for (const t of i.tags) expect(i.summary).toContain(t);
  });

  it("finds the changes and incidents on a tag", () => {
    const tags = { "change-1": "P-101", "change-2": "P-102", "change-5": "E-101" };
    expect(slotsForTag("P-101", tags)).toEqual(["change-1", "incident-1", "incident-2"]);
    expect(slotsForTag("P-102", tags)).toEqual(["change-2"]);
    expect(slotsForTag("E-101", tags)).toEqual(["change-5", "incident-1", "incident-3"]);
  });
});

describe("datasheetBody", () => {
  it("lists every recorded design value with its source, and links each item", () => {
    const body = datasheetBody(p101, [{ key: "MOC-13", url: "https://x.atlassian.net/browse/MOC-13", summary: "P-101: 240 → 260 mm" }]);
    expect(body).toContain("<td>Shutoff head</td><td>95 m</td><td>VENDOR, vendor curve, 240 mm impeller</td>");
    expect(body).toContain("<td>Impeller diameter</td><td>240 mm</td>");
    expect(body).toContain("Discharges to E-101.");
    expect(body).toContain('<a href="https://x.atlassian.net/browse/MOC-13">MOC-13</a>: P-101: 240 → 260 mm');
    expect(datasheetTitle(p101)).toBe("P-101 datasheet · Feed pump P-101");
  });

  it("escapes text and says when nothing is recorded", () => {
    const body = datasheetBody(p101, []);
    expect(body).toContain("None recorded.");
    expect(datasheetBody(p101, [{ key: "K-1", url: "u", summary: "a <b> & \"c\"" }])).toContain("a &lt;b&gt; &amp; &quot;c&quot;");
  });

  it("prints a field named constructor or toString under its own name, never Object's function", () => {
    const odd = { ...p101, design: { constructor: { value: 1, unit: "m", source: "USER" }, toString: { value: 2, unit: "m", source: "USER" } } } as typeof p101;
    const body = datasheetBody(odd, []);
    expect(body).toContain("<td>constructor</td><td>1 m</td>");
    expect(body).toContain("<td>toString</td><td>2 m</td>");
    expect(body).not.toContain("native code");
  });

  it("names the relief valve and its scenarios for an exchanger", () => {
    const e101 = loadPlant().find((e) => e.tag === "E-101")!;
    expect(datasheetBody(e101, [])).toContain("Protected by PSV-101 (scenarios covered: fire, tube rupture).");
  });
});

describe("seedIncidents", () => {
  it("creates each incident once as a Bug, and reuses recorded ones that still exist", async () => {
    let n = 30;
    h.responder.fn = (_a, method, path) => {
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      if (path.startsWith("/rest/api/3/issue/MOC-9")) throw new JiraError("gone", 404);
      return {};
    };
    const state: RecordsState = { items: { "incident-1": "MOC-20", "incident-2": "MOC-9" }, pages: {} };
    await seedIncidents(project, state);
    const posts = calls.filter((c) => c.path === "/rest/api/3/issue");
    expect(posts).toHaveLength(2); // incident-2 (deleted) and incident-3 (new)
    expect((posts[0]!.body as { fields: { issuetype: { id: string } } }).fields.issuetype.id).toBe("2");
    expect(state.items).toEqual({ "incident-1": "MOC-20", "incident-2": "MOC-30", "incident-3": "MOC-31" });
  });
});

describe("seedLinks", () => {
  it("adds only the links that are missing, in either direction", async () => {
    const keys = { ...changeKeys, "incident-1": "MOC-20", "incident-2": "MOC-21", "incident-3": "MOC-22" };
    h.responder.fn = (_a, _m, path) => {
      if (path === "/rest/api/3/issue/MOC-13?fields=issuelinks") return { fields: { issuelinks: [{ outwardIssue: { key: "MOC-20" } }] } };
      if (path === "/rest/api/3/issue/MOC-16?fields=issuelinks") return { fields: { issuelinks: [{ inwardIssue: { key: "MOC-13" } }] } };
      if (path.endsWith("?fields=issuelinks")) return { fields: { issuelinks: [] } };
      return {};
    };
    const added = await seedLinks(keys);
    const posts = calls.filter((c) => c.path === "/rest/api/3/issueLink");
    expect(added).toBe(DEMO_LINKS.length - 2);
    expect(posts).toHaveLength(DEMO_LINKS.length - 2);
    expect(posts[0]!.body).toEqual({ type: { name: "Relates" }, outwardIssue: { key: "MOC-16" }, inwardIssue: { key: "MOC-20" } });
  });

  it("skips a link whose item is missing", async () => {
    h.responder.fn = () => ({ fields: { issuelinks: [] } });
    expect(await seedLinks({ "change-1": "MOC-13" })).toBe(0);
  });
});

describe("upsertPage", () => {
  const space = { id: "77", key: "PLANT" };

  it("creates a page that does not exist", async () => {
    h.responder.fn = (_a, method, path) => {
      if (method === "GET") return { results: [], _links: { base: "https://x.atlassian.net/wiki" } };
      if (path === "/wiki/api/v2/pages") return { id: "501", title: "T", _links: { base: "https://x.atlassian.net/wiki", webui: "/spaces/PLANT/pages/501/T" } };
      return {};
    };
    const p = await upsertPage(space, "T", "<p>a</p>", undefined);
    expect(p).toEqual({ id: "501", hash: hashOf("<p>a</p>"), url: "https://x.atlassian.net/wiki/spaces/PLANT/pages/501/T", changed: true, version: 1 });
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ spaceId: "77", title: "T", body: { representation: "storage", value: "<p>a</p>" } });
  });

  it("leaves a page alone when the body Margin wrote last is unchanged", async () => {
    h.responder.fn = () => ({ results: [{ id: "501", title: "T", _links: { webui: "/p/501" } }], _links: { base: "https://b" } });
    const p = await upsertPage(space, "T", "<p>a</p>", { id: "501", hash: hashOf("<p>a</p>") });
    expect(p.changed).toBe(false);
    expect(p.url).toBe("https://b/p/501");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("updates the page with the next version number when the body changed", async () => {
    h.responder.fn = (_a, _m, path) =>
      path === "/wiki/api/v2/pages/501" ? { id: "501", title: "T", version: { number: 4 } } : { results: [{ id: "501", title: "T" }] };
    const p = await upsertPage(space, "T", "<p>b</p>", { id: "501", hash: hashOf("<p>a</p>") });
    expect(p.changed).toBe(true);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.path).toBe("/wiki/api/v2/pages/501");
    expect(put.body).toMatchObject({ version: { number: 5 }, body: { value: "<p>b</p>" } });
  });
});

describe("datasheets", () => {
  it("links the item with a stable globalId so a rerun updates rather than adds", async () => {
    h.responder.fn = () => ({});
    await linkDatasheet("MOC-13", { id: "501", url: "https://b/p/501" }, "P-101 datasheet");
    await linkDatasheet("MOC-13", { id: "501", url: "https://b/p/501" }, "P-101 datasheet");
    const bodies = calls.map((c) => c.body as { globalId: string });
    expect(bodies[0]!.globalId).toBe("margin-datasheet-page-501");
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it("writes one page per equipment and links each of its items to it", async () => {
    let page = 600;
    h.responder.fn = (a, method, path) => {
      if (path === "/rest/api/3/serverInfo") return { baseUrl: "https://x.atlassian.net" };
      if (a === "confluence" && path.startsWith("/wiki/api/v2/spaces")) return { results: [{ id: "77", key: "PLANT", name: "Plant Engineering" }] };
      if (a === "confluence" && method === "GET") return { results: [] };
      if (path === "/wiki/api/v2/pages") return { id: String(page++), _links: { base: "https://x.atlassian.net/wiki", webui: `/p/${page}` } };
      return {};
    };
    const state: RecordsState = { items: { "incident-1": "MOC-20", "incident-2": "MOC-21", "incident-3": "MOC-22" }, pages: {} };
    await seedDatasheets(state, { ...changeKeys, ...state.items });
    expect(Object.keys(state.pages)).toEqual(["P-101", "E-101", "P-102"]);
    expect(state.spaceKey).toBe("PLANT");
    const linked = (id: string) => calls.filter((c) => c.path.endsWith("/remotelink") && (c.body as { globalId: string }).globalId === `margin-datasheet-page-${id}`).map((c) => c.path.split("/")[5]);
    // P-101: changes 1, 3, 4, 6 and incidents 1, 2.
    expect(linked(state.pages["P-101"]!.id)).toEqual(["MOC-13", "MOC-15", "MOC-16", "MOC-18", "MOC-20", "MOC-21"]);
    expect(linked(state.pages["P-102"]!.id)).toEqual(["MOC-14"]);
  });
});

describe("seedRecords", () => {
  it("saves what it made, and a failing Confluence never stops the Jira records", async () => {
    let n = 40;
    h.responder.fn = (a, method, path) => {
      if (path.endsWith("/properties/margin.records") && method === "GET") throw new JiraError("missing", 404);
      if (path === "/rest/api/3/issue" && method === "POST") return { key: `MOC-${n++}` };
      if (path.endsWith("?fields=issuelinks")) return { fields: { issuelinks: [] } };
      if (a === "confluence") throw new JiraError("Confluence is not installed", 404);
      return {};
    };
    await seedRecords(project, changeKeys);
    expect(calls.filter((c) => c.path === "/rest/api/3/issueLink")).toHaveLength(DEMO_LINKS.length);
    const saves = calls.filter((c) => c.method === "PUT" && c.path.endsWith("margin.records"));
    expect(saves.at(-1)!.body).toMatchObject({ items: { "incident-1": "MOC-40", "incident-2": "MOC-41", "incident-3": "MOC-42" }, pages: {} });
  });
});

describe("the datasheet space on a busy site", () => {
  /** `spaces`: key → name of spaces that exist. */
  function site(spaces: Record<string, string>) {
    h.responder.fn = (a, method, path, body) => {
      if (a !== "confluence") return {};
      const m = /\/wiki\/api\/v2\/spaces\?keys=(.+)$/.exec(path);
      if (m) return { results: spaces[m[1]!] !== undefined ? [{ id: `id-${m[1]}`, key: m[1], name: spaces[m[1]!] }] : [] };
      if (path === "/wiki/rest/api/space" && method === "POST") {
        const b = body as { key: string; name: string };
        spaces[b.key] = b.name;
        return {};
      }
      return {};
    };
  }
  const creates = () => calls.filter((c) => c.method === "POST" && c.path === "/wiki/rest/api/space").map((c) => (c.body as { key: string }).key);

  it("creates PLANT when it is free, and records it", async () => {
    site({});
    expect((await findOrCreateSpace()).key).toBe("PLANT");
    expect(creates()).toEqual(["PLANT"]);
    expect(store.get("margin:space-key")).toBe("PLANT");
  });

  it("reuses Margin's own Plant Engineering space at PLANT", async () => {
    site({ PLANT: "Plant Engineering" });
    expect((await findOrCreateSpace()).key).toBe("PLANT");
    expect(creates()).toEqual([]);
  });

  it("never writes into another team's PLANT space: uses MGNPLANT instead, and the MOC package follows it", async () => {
    site({ PLANT: "Plant Operations Wiki" });
    expect((await findOrCreateSpace()).key).toBe("MGNPLANT");
    expect(creates()).toEqual(["MGNPLANT"]);
    calls.length = 0;
    // The package writer asks with no key; the recorded one wins.
    expect((await findOrCreateSpace()).key).toBe("MGNPLANT");
    expect(calls.filter((c) => c.path.includes("keys=PLANT"))).toEqual([]);
  });

  it("uses a space named in MARGIN_CONFLUENCE_SPACE as it is", async () => {
    site({ DOCS: "Engineering docs" });
    process.env["MARGIN_CONFLUENCE_SPACE"] = "DOCS";
    expect((await findOrCreateSpace()).key).toBe("DOCS");
    expect(creates()).toEqual([]);
  });
});
