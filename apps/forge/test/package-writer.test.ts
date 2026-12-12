import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));

type Call = { api: "jira" | "confluence"; method: string; path: string; as: string; body?: unknown };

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
    calls: [] as Call[],
    responder: { fn: (_c: Call): unknown => ({}) },
    change: undefined as unknown,
    records: [] as unknown[],
  };
});
const { JiraError, calls } = h;

// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => {
  const call = (a: "jira" | "confluence") =>
    vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown; as?: string } = {}) => {
      const c: Call = { api: a, method: init.method ?? "GET", path: path.value, as: init.as ?? "app", body: init.body };
      h.calls.push(c);
      return { status: 200, body: h.responder.fn(c) };
    });
  return {
    JiraError: h.JiraError,
    jiraJson: call("jira"),
    confluenceJson: call("confluence"),
    readChangeProperty: vi.fn(async () => h.change),
  };
});
// The searchable copy of the verdict (issue property `margin`) has its own tests in search-property.test.ts.
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));
vi.mock("../backend/store.ts", () => ({
  saveRecord: vi.fn(async (r: unknown) => {
    h.records.unshift(r);
  }),
  listRecords: vi.fn(async () => h.records),
  savePackageRef: vi.fn(async () => {}),
}));
vi.mock("../backend/graph.ts", () => ({
  equipmentHistory: vi.fn(async (_w: unknown, tag: string | undefined) => ({
    tag,
    incidents: [{ key: "MOC-19", summary: "Incident 2025-08-14: P-101 tripped", type: "Task", status: "Done", url: "https://x.atlassian.net/browse/MOC-19", date: "2025-08-14", why: ["linked"] }],
    changes: [],
    pages: [],
    failed: [],
    truncated: false,
  })),
}));

import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { equipmentHistory } from "../backend/graph.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { PACKAGES_PARENT_TITLE, asUserThenApp, packageLinkId, refusedAsUser, writePackage } from "../backend/package.ts";
import { listRecords, savePackageRef } from "../backend/store.ts";

const demo = (slot: string) => structuredClone(DEMO_CHANGES.find((d) => d.slot === slot)!.change);

/** A tiny Confluence + Jira: pages by title, versions, and an optional refusal of the user. */
function site(opts: { refuseUser?: number; pages?: { id: string; title: string; version: number; body?: string }[] } = {}) {
  const pages = opts.pages ?? [];
  const links = new Map<string, unknown>();
  let next = 700;
  h.responder.fn = (c) => {
    if (c.as === "user" && opts.refuseUser && c.api === "confluence" && c.method !== "GET") {
      throw new JiraError(`${c.method} ${c.path} → HTTP ${opts.refuseUser}: no permission`, opts.refuseUser);
    }
    if (c.api === "jira" && c.path.startsWith("/rest/api/3/issue/MOC-13?")) return { id: "10013", key: "MOC-13", fields: { summary: "P-101 impeller", project: { id: "10202" } } };
    if (c.api === "jira" && c.path === "/rest/api/3/serverInfo") return { baseUrl: "https://x.atlassian.net" };
    if (c.api === "jira" && c.path.includes("/remotelink?globalId=")) {
      const l = links.get(decodeURIComponent(c.path.split("globalId=")[1]!));
      if (!l) throw new JiraError("HTTP 404: no such link", 404);
      return l;
    }
    if (c.api === "jira" && c.path.endsWith("/remotelink")) {
      const b = c.body as { globalId: string };
      links.set(b.globalId, b);
      return { id: 1 };
    }
    if (c.api === "confluence" && c.path.startsWith("/wiki/api/v2/spaces?keys=")) return { results: [{ id: "S1", key: "PLANT", name: "Plant Engineering" }] };
    if (c.api === "confluence" && c.method === "GET" && c.path.startsWith("/wiki/api/v2/pages?")) {
      const title = decodeURIComponent(/title=([^&]*)/.exec(c.path)![1]!);
      const p = pages.find((x) => x.title === title);
      return { results: p ? [{ id: p.id, title: p.title, _links: { webui: `/spaces/PLANT/pages/${p.id}` } }] : [], _links: { base: "https://x.atlassian.net/wiki" } };
    }
    if (c.api === "confluence" && c.method === "POST" && c.path === "/wiki/api/v2/pages") {
      const b = c.body as { title: string; body: { value: string } };
      const p = { id: String(next++), title: b.title, version: 1, body: b.body.value };
      pages.push(p);
      return { id: p.id, title: p.title, _links: { base: "https://x.atlassian.net/wiki", webui: `/spaces/PLANT/pages/${p.id}` } };
    }
    const byId = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(c.path);
    if (c.api === "confluence" && byId) {
      const p = pages.find((x) => x.id === byId[1])!;
      if (c.method === "GET") return { id: p.id, title: p.title, version: { number: p.version } };
      const b = c.body as { version: { number: number }; body: { value: string } };
      p.version = b.version.number;
      p.body = b.body.value;
      return {};
    }
    throw new Error(`unexpected ${c.api} ${c.method} ${c.path}`);
  };
  return pages;
}

const ctx = { who: { accountId: "acc-1" }, cloudId: "cloud-1" };

beforeEach(() => {
  calls.length = 0;
  h.records.length = 0;
  h.change = demo("change-1");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("writePackage", () => {
  it("first write: creates the page under the packages parent as the user, links it and records the run", async () => {
    const pages = site();
    const r = await writePackage("MOC-13", ctx);
    expect(r).toMatchObject({ issueKey: "MOC-13", title: "MOC package · MOC-13", outcome: "created", wroteAs: "user", verdict: "BLOCK", allowedOnApproval: false, version: 1 });
    expect(r.url).toBe(`https://x.atlassian.net/wiki/spaces/PLANT/pages/${r.pageId}`);
    // The panel shows when it was written straight from this result (a missing value crashed it, found by hand).
    expect(r.at).toBe((h.records[0] as { at: string }).at);
    expect(r.warnings).toEqual([]);

    const parent = pages.find((p) => p.title === PACKAGES_PARENT_TITLE)!;
    const create = calls.find((c) => c.method === "POST" && c.path === "/wiki/api/v2/pages" && (c.body as { title: string }).title === r.title)!;
    expect(create.as).toBe("user");
    expect(create.body).toMatchObject({ spaceId: "S1", parentId: parent.id, body: { representation: "storage" } });
    const body = (create.body as { body: { value: string } }).body.value;
    expect(body).toContain("MOC-19");
    expect(body).toContain(r.recordId);

    const link = calls.find((c) => c.method === "POST" && c.path === "/rest/api/3/issue/MOC-13/remotelink")!;
    expect(link).toMatchObject({ method: "POST", as: "user" });
    expect(link.body).toMatchObject({ globalId: packageLinkId("MOC-13"), relationship: "MOC package", object: { url: r.url, title: r.title } });

    expect(h.records).toHaveLength(1);
    expect(h.records[0]).toMatchObject({ id: r.recordId, surface: "moc-package", actor: { accountId: "acc-1" }, status: "BLOCK" });
    expect(vi.mocked(readChangeProperty)).toHaveBeenCalledWith("MOC-13", "user");
    expect(vi.mocked(savePackageRef)).toHaveBeenLastCalledWith("MOC-13", {
      url: r.url,
      title: r.title,
      pageId: r.pageId,
      at: (h.records[0] as { at: string }).at,
      wroteAs: "user",
      verdict: "BLOCK",
      recordId: r.recordId,
      version: 1,
      warnings: [],
    });
    expect(vi.mocked(equipmentHistory)).toHaveBeenCalledWith({ cloudId: "cloud-1", issueId: "10013", issueKey: "MOC-13", projectId: "10202" }, "P-101");
  });

  it("second write: updates the same page with the next version and the same link id, no second page", async () => {
    const pages = site();
    const first = await writePackage("MOC-13", ctx);
    const second = await writePackage("MOC-13", ctx);
    expect(second.pageId).toBe(first.pageId);
    expect(second).toMatchObject({ outcome: "updated", version: 2 });
    expect(pages.filter((p) => p.title === first.title)).toHaveLength(1);
    expect(pages.filter((p) => p.title === PACKAGES_PARENT_TITLE)).toHaveLength(1);
    // The parent page is found, never rewritten.
    expect(calls.filter((c) => c.method === "PUT" && c.path === `/wiki/api/v2/pages/${pages.find((p) => p.title === PACKAGES_PARENT_TITLE)!.id}`)).toEqual([]);
    // Same page, same verdict: the link is already right, so the work item is not touched again.
    const posts = calls.filter((c) => c.method === "POST" && c.path.endsWith("/remotelink")).map((c) => (c.body as { globalId: string }).globalId);
    expect(posts).toEqual([packageLinkId("MOC-13")]);
    // The page now cites the second run, and its history lists both.
    const page = pages.find((p) => p.id === first.pageId)!;
    expect(page.body).toContain(second.recordId);
    const trail = page.body!.slice(page.body!.indexOf("<h2>6. Verdict history</h2>"), page.body!.indexOf("<h2>7. Sign-off</h2>"));
    expect(trail.match(/<td>MOC package<\/td>/g)).toHaveLength(2);
    const put = calls.find((c) => c.method === "PUT" && c.path === `/wiki/api/v2/pages/${first.pageId}`)!;
    expect((put.body as { version: { message: string } }).version.message).toBe(`Margin: BLOCK, verdict record ${second.recordId}`);
  });

  it("refreshes the link when the verdict on it changed, under the same globalId", async () => {
    site();
    await writePackage("MOC-13", ctx);
    h.change = demo("change-2"); // P-102: NEEDS_MOC
    await writePackage("MOC-13", ctx);
    const posts = calls.filter((c) => c.method === "POST" && c.path.endsWith("/remotelink"));
    expect(posts).toHaveLength(2);
    expect(posts.map((c) => (c.body as { globalId: string }).globalId)).toEqual([packageLinkId("MOC-13"), packageLinkId("MOC-13")]);
    expect((posts[1]!.body as { object: { summary: string } }).object.summary).toMatch(/^NEEDS_MOC: /);
  });

  it.each([403, 401, 404])("writes as the app when Confluence refuses the user with HTTP %s, and says so", async (status) => {
    site({ refuseUser: status });
    const r = await writePackage("MOC-13", ctx);
    expect(r.wroteAs).toBe("app");
    expect(r.fallbackReason).toContain(`HTTP ${status}`);
    const create = calls.filter((c) => c.method === "POST" && c.path === "/wiki/api/v2/pages" && (c.body as { title: string }).title === r.title);
    expect(create.map((c) => c.as)).toEqual(["user", "app"]);
  });

  it("does not retry as the app on a bad request (that is a bug, not a permission)", async () => {
    site();
    const inner = h.responder.fn;
    h.responder.fn = (c) => {
      if (c.method === "POST" && c.path === "/wiki/api/v2/pages" && (c.body as { title: string }).title !== PACKAGES_PARENT_TITLE) throw new JiraError("HTTP 400: invalid storage format", 400);
      return inner(c);
    };
    await expect(writePackage("MOC-13", ctx)).rejects.toThrow("invalid storage format");
    expect(calls.filter((c) => c.method === "POST" && c.path === "/wiki/api/v2/pages" && c.as === "app" && (c.body as { title: string }).title !== PACKAGES_PARENT_TITLE)).toEqual([]);
  });

  it("someone who cannot see the item writes nothing", async () => {
    site();
    vi.mocked(readChangeProperty).mockRejectedValueOnce(new JiraError("could not read MOC-13 (HTTP 403)", 403));
    await expect(writePackage("MOC-13", ctx)).rejects.toThrow("HTTP 403");
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(h.records).toEqual([]);
  });

  it("a failed link, an unreadable history or graph are warnings; the page is still written", async () => {
    site();
    const inner = h.responder.fn;
    h.responder.fn = (c) => {
      if (c.path.includes("/remotelink")) throw new Error("HTTP 500");
      return inner(c);
    };
    vi.mocked(listRecords).mockRejectedValueOnce(new Error("storage down"));
    vi.mocked(equipmentHistory).mockRejectedValueOnce(new Error("graph down"));
    const r = await writePackage("MOC-13", ctx);
    expect(r.outcome).toBe("created");
    expect(r.warnings.join(" | ")).toContain("link on MOC-13 could not be added: HTTP 500");
    expect(r.warnings.join(" | ")).toContain("verdict history could not be read: storage down");
    expect(r.warnings.join(" | ")).toContain("equipment history could not be read: graph down");
  });

  it("without a site id the page says the graph was not asked", async () => {
    const pages = site();
    const r = await writePackage("MOC-13", { who: {} });
    expect(r.warnings.join(" ")).toContain("did not say which site");
    expect(pages.find((p) => p.id === r.pageId)!.body).toContain("could not be read from the Teamwork Graph");
  });

  it("an item with no change recorded still gets a package that says so", async () => {
    const pages = site();
    h.change = undefined;
    const r = await writePackage("MOC-13", ctx);
    expect(r.verdict).toBe("NEEDS_DATA");
    expect(pages.find((p) => p.id === r.pageId)!.body).toContain("No change is recorded on this work item.");
    expect(vi.mocked(equipmentHistory)).toHaveBeenLastCalledWith(expect.anything(), undefined);
  });
});

describe("asUserThenApp", () => {
  it("returns the user's result when allowed", async () => {
    expect(await asUserThenApp("x", async (as) => as)).toEqual({ value: "user", as: "user" });
  });

  it("falls back on a consent or authentication error thrown by the SDK", async () => {
    const r = await asUserThenApp("x", async (as) => {
      if (as === "user") throw Object.assign(new Error("needs consent"), { name: "NEEDS_AUTHENTICATION_ERR" });
      return 1;
    });
    expect(r).toEqual({ value: 1, as: "app", reason: "needs consent" });
  });

  it("rethrows anything else", async () => {
    await expect(asUserThenApp("x", async () => Promise.reject(new Error("socket hang up")))).rejects.toThrow("socket hang up");
  });

  it("classifies refusals", () => {
    expect(refusedAsUser(new JiraError("x", 403))).toBe(true);
    expect(refusedAsUser(new JiraError("x", 500))).toBe(false);
    expect(refusedAsUser(new JiraError("x", 400))).toBe(false);
    expect(refusedAsUser(undefined)).toBe(false);
  });
});
