import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CYPHER,
  type CustomQueryData,
  type GraphResponse,
  type SpaceQueryData,
  type WorkItemNode,
  explainError,
  isIncident,
  issueAri,
  mentionsTag,
  occurredOn,
  QUERY_KEYS,
  queryKey,
  shapeHistory,
  spaceAri,
  unregistered,
} from "../backend/core/graph.ts";

const CLOUD = "f595a1d4-2b7a-440c-a392-c16261be781a";
const SITE = "https://one-atlas-odht.atlassian.net";

function item(key: string, summary: string, type = "Task", createdAt = "2026-12-03T11:58:23.883Z"): WorkItemNode {
  return { __typename: "JiraWorkItem", key, summary, issueType: { name: type }, status: { name: "Backlog" }, createdAt, webUrl: `${SITE}/browse/${key}` };
}

/** A customQuery answer in the shape the gateway returned on the demo site (2026-12-04). */
function custom(nodes: object[], hasNextPage = false): GraphResponse<CustomQueryData> {
  return {
    data: {
      customQuery: {
        edges: nodes.map((data, i) => ({ node: { columns: [{ key: "x", value: { __typename: "CypherQueryResultNode", id: `ari-${i}`, data } }] } })),
        pageInfo: { hasNextPage },
      },
    },
  };
}

function space(nodes: WorkItemNode[], next?: string): GraphResponse<SpaceQueryData> {
  return { data: { jiraSpaceWorkItems: { edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null } } } };
}

const page = {
  __typename: "ConfluencePage",
  title: "P-101 datasheet · Feed pump P-101",
  webUrl: `${SITE}/wiki/spaces/PLANT/pages/4620289/P-101+datasheet+Feed+pump+P-101`,
  lastUpdatedAt: "2026-12-03T20:39:29.410Z",
};
const remote = { __typename: "JiraWorkItemRemoteLink", title: page.title, webUrl: page.webUrl, relationship: "datasheet" };

const MOC13 = item("MOC-13", "P-101: replace impeller 240 mm → 260 mm");
const MOC14 = item("MOC-14", "P-102: replace impeller 240 mm → 260 mm");
const MOC15 = item("MOC-15", "P-101: replacement impeller from a new supplier (240 mm, same spec)", "Task", "2026-12-03T11:58:22.000Z");
const MOC16 = item("MOC-16", "P-101: 260 mm impeller, vendor curve attached (shutoff head 100 m)");
const MOC18 = item("MOC-18", "P-101: replace impeller 240 mm → 245 mm", "Task", "2026-12-03T11:58:25.945Z");
const MOC19 = item("MOC-19", "Incident 2025-08-14: P-101 tripped on high discharge pressure, E-101 inlet flange weeping", "Bug", "2026-12-03T20:39:18.596Z");
const MOC20 = item("MOC-20", "Incident 2026-03-02: P-101 mechanical seal leak after a dry run", "Bug");
const MOC21 = item("MOC-21", "Incident 2026-06-19: E-101 temporary bypass hose found kinked", "Bug");

describe("ARIs", () => {
  it("builds the work item and space ARIs the graph uses", () => {
    expect(issueAri(CLOUD, "66412")).toBe(`ari:cloud:jira:${CLOUD}:issue/66412`);
    expect(spaceAri(CLOUD, "10202")).toBe(`ari:cloud:jira:${CLOUD}:project/10202`);
  });
});

describe("mentionsTag", () => {
  it("matches the tag as a whole token, any case", () => {
    expect(mentionsTag("P-101: replace impeller", "P-101")).toBe(true);
    expect(mentionsTag("Incident: p-101 tripped", "P-101")).toBe(true);
    expect(mentionsTag("bypass around E-101.", "E-101")).toBe(true);
    expect(mentionsTag("(P-101)", "P-101")).toBe(true);
  });

  it("does not match a longer tag or a tag inside another", () => {
    expect(mentionsTag("P-1010 seal", "P-101")).toBe(false);
    expect(mentionsTag("XP-101 seal", "P-101")).toBe(false);
    expect(mentionsTag("P-101-A seal", "P-101")).toBe(false);
    expect(mentionsTag("P-102 seal", "P-101")).toBe(false);
    expect(mentionsTag(undefined, "P-101")).toBe(false);
    expect(mentionsTag("P-101", "")).toBe(false);
  });

  it("treats regex characters in a tag literally", () => {
    expect(mentionsTag("PSV.101 lifted", "PSV.101")).toBe(true);
    expect(mentionsTag("PSVx101 lifted", "PSV.101")).toBe(false);
  });
});

describe("isIncident and occurredOn", () => {
  it("knows an incident by its type or its summary, not by being a bug", () => {
    expect(isIncident({ issueType: { name: "Incident" }, summary: "Seal leak" })).toBe(true);
    expect(isIncident(MOC19)).toBe(true);
    expect(isIncident({ issueType: { name: "Bug" }, summary: "Panel typo" })).toBe(false);
    expect(isIncident(MOC13)).toBe(false);
  });

  it("dates an incident by the date in its summary, else by when it was logged", () => {
    expect(occurredOn(MOC19)).toBe("2025-08-14");
    expect(occurredOn(MOC13)).toBe("2026-12-03");
    expect(occurredOn({})).toBeUndefined();
  });
});

describe("shapeHistory", () => {
  // What the demo site returned for MOC-13 (P-101) on 2026-12-04.
  const answers = {
    linkedOut: custom([MOC16, MOC18, MOC19]),
    linkedIn: custom([]),
    pages: custom([page]),
    remoteLinks: custom([remote]),
    space: [space([MOC14, MOC21, MOC19, MOC20, MOC18, MOC16, MOC15, MOC13])],
  };

  it("joins linked items and items naming the tag, splits incidents from changes, newest first", () => {
    const h = shapeHistory("MOC-13", "P-101", answers);
    expect(h.incidents.map((i) => [i.key, i.date, i.why])).toEqual([
      ["MOC-20", "2026-03-02", ["names-tag"]],
      ["MOC-19", "2025-08-14", ["linked", "names-tag"]],
    ]);
    expect(h.changes.map((i) => [i.key, i.why])).toEqual([
      ["MOC-18", ["linked", "names-tag"]],
      ["MOC-16", ["linked", "names-tag"]],
      ["MOC-15", ["names-tag"]],
    ]);
    expect(h.failed).toEqual([]);
    expect(h.truncated).toBe(false);
  });

  it("never lists the item itself, nor equipment the item does not concern", () => {
    const h = shapeHistory("MOC-13", "P-101", answers);
    const keys = [...h.incidents, ...h.changes].map((i) => i.key);
    expect(keys).not.toContain("MOC-13");
    expect(keys).not.toContain("MOC-14"); // P-102
    expect(keys).not.toContain("MOC-21"); // E-101 only
  });

  it("shows a datasheet once, as the Confluence page, with the remote link's relationship", () => {
    const h = shapeHistory("MOC-13", "P-101", answers);
    expect(h.pages).toEqual([
      { title: page.title, url: page.webUrl, kind: "confluence-page", relationship: "datasheet", updated: "2026-12-03" },
    ]);
  });

  it("keeps a remote link that is not a Confluence page", () => {
    const pdf = { __typename: "JiraWorkItemRemoteLink", title: "Vendor curve", webUrl: "https://vendor.example/curve.pdf", relationship: "vendor data" };
    const h = shapeHistory("MOC-13", "P-101", { ...answers, remoteLinks: custom([remote, pdf]) });
    expect(h.pages.map((p) => [p.title, p.kind])).toEqual([
      [page.title, "confluence-page"],
      ["Vendor curve", "remote-link"],
    ]);
  });

  it("with no tag, shows only what the graph links to the item and does not need the space", () => {
    const h = shapeHistory("MOC-13", undefined, { ...answers, space: undefined });
    expect([...h.incidents, ...h.changes].map((i) => i.key).sort()).toEqual(["MOC-16", "MOC-18", "MOC-19"]);
    expect(h.failed).toEqual([]);
  });

  it("is empty, with nothing failed, when the graph has nothing for the item", () => {
    const h = shapeHistory("MOC-99", "T-1", { linkedOut: custom([]), linkedIn: custom([]), pages: custom([]), remoteLinks: custom([]), space: [space([])] });
    expect(h).toEqual({ tag: "T-1", incidents: [], changes: [], pages: [], failed: [], truncated: false });
  });

  it("reports a query that failed and still shows the others", () => {
    const notFound = { data: { customQuery: null }, errors: [{ message: "No persisted Cypher query found", extensions: { code: "QUERY_NOT_FOUND" } }] };
    const h = shapeHistory("MOC-13", "P-101", { ...answers, pages: notFound });
    expect(h.failed).toEqual([{ query: "Confluence pages", message: explainError(notFound.errors[0]!) }]);
    expect(h.failed[0]!.message).toMatch(/not registered for this app/);
    expect(h.pages.map((p) => p.kind)).toEqual(["remote-link"]);
    expect(h.changes.length).toBeGreaterThan(0);
  });

  it("reports a transport failure and a missing answer", () => {
    const down = { errors: [{ message: "Teamwork Graph answered HTTP 503: unavailable" }] };
    const h = shapeHistory("MOC-13", "P-101", { linkedOut: down, linkedIn: custom([]), pages: custom([]), remoteLinks: custom([]) });
    expect(h.failed).toEqual([
      { query: "linked work items (out)", message: "Teamwork Graph answered HTTP 503: unavailable" },
      { query: "work items in the space", message: "no answer" },
    ]);
  });

  it("says when a query had more results than were read", () => {
    expect(shapeHistory("MOC-13", "P-101", { ...answers, linkedOut: custom([MOC16], true) }).truncated).toBe(true);
    expect(shapeHistory("MOC-13", "P-101", { ...answers, space: [space([MOC15], "IAU=")] }).truncated).toBe(true);
  });

  it("reads every page of the space it was given", () => {
    const h = shapeHistory("MOC-13", "P-101", { ...answers, space: [space([MOC14], "c1"), space([MOC20])] });
    expect(h.incidents.map((i) => i.key)).toContain("MOC-20");
  });

  it("is the same on every load: order does not depend on the order the graph answers in", () => {
    const shuffled = { ...answers, linkedOut: custom([MOC19, MOC18, MOC16]), space: [space([MOC13, MOC15, MOC16, MOC18, MOC20, MOC19, MOC21, MOC14])] };
    expect(shapeHistory("MOC-13", "P-101", shuffled)).toEqual(shapeHistory("MOC-13", "P-101", answers));
  });
});

describe("persisted query keys per app id", () => {
  const MANIFEST_APP = "36fdee43-6895-4bb2-a518-7bd076fcc4b7";

  it("has a key for every query, for every app id listed", () => {
    for (const keys of Object.values(QUERY_KEYS)) {
      expect(Object.keys(keys).sort()).toEqual(Object.keys(CYPHER).sort());
      expect(new Set(Object.values(keys)).size).toBe(Object.keys(CYPHER).length);
    }
  });

  it("gives the manifest app its registered keys", () => {
    expect(queryKey(MANIFEST_APP, "linkedOut")).toBe("6692ea8d-1289-42bc-85f9-b6e6493e2d5f");
  });

  it("has keys for the listing app named in listing/app.json", () => {
    const listing = JSON.parse(readFileSync(new URL("../listing/app.json", import.meta.url), "utf8")) as { appId: string };
    expect(listing.appId).not.toBe(MANIFEST_APP);
    expect(QUERY_KEYS[listing.appId]).toBeDefined();
  });

  it("gives an app id with no keys nothing, which reads as not registered", () => {
    expect(queryKey("00000000-0000-0000-0000-000000000000", "pages")).toBeUndefined();
    expect(queryKey(undefined, "pages")).toBeUndefined();
    const answer = unregistered("00000000-0000-0000-0000-000000000000");
    expect(explainError(answer.errors![0]!)).toMatch(/not registered for this app/);
  });

  it("never lets two app ids share a key", () => {
    const all = Object.values(QUERY_KEYS).flatMap((k) => Object.values(k));
    expect(new Set(all).size).toBe(all.length);
  });
});
