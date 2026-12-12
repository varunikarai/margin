import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

// Every read and write the agent's tools could make is mocked, so a refusal can be shown to make none of them.
vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn(), jiraJson: vi.fn() }));
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));
vi.mock("../backend/package.ts", () => ({ writePackage: vi.fn() }));

import { checkChange, explainVerdict, keyFromContext, postVerdictComment } from "../backend/action.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { jiraJson, readChangeProperty } from "../backend/jira.ts";
import { saveRecord } from "../backend/store.ts";

const read = vi.mocked(readChangeProperty);
const post = vi.mocked(jiraJson);
const save = vi.mocked(saveRecord);
const onItem = (issueKey: string) => ({ context: { cloudId: "c", jira: { resourceType: "issue", issueKey, projectKey: issueKey.split("-")[0] } } });

beforeEach(() => {
  read.mockReset();
  post.mockReset();
  save.mockReset();
  save.mockResolvedValue(undefined);
  read.mockResolvedValue(DEMO_CHANGES.find((d) => d.slot === "change-1")!.change);
  post.mockResolvedValue({ status: 201, body: { id: "10500" } });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Margin MOC reviewer agent", () => {
  it("is in the manifest with a name of 30 characters or fewer (55 for the task), and every action it lists exists", () => {
    const m = parse(readFileSync(new URL("../manifest.yml", import.meta.url), "utf8")) as {
      modules: { "rovo:agent": { key: string; name: string; prompt: string; actions: string[] }[]; action: { key: string }[] };
    };
    const agent = m.modules["rovo:agent"].find((a) => a.key === "margin-moc-reviewer")!;
    expect(agent.name).toBe("Margin MOC reviewer");
    expect(agent.name.length).toBeLessThanOrEqual(30);
    const actions = new Set(m.modules.action.map((a) => a.key));
    for (const a of agent.actions) expect(actions.has(a)).toBe(true);
    expect(agent.prompt).toMatch(/MOC keys only/);
    expect(agent.prompt).toMatch(/never approve, transition or assign/i);
    // Posting is opt-in: "check this item" checks, it does not comment.
    expect(agent.prompt).toMatch(/post_verdict_comment only when the user asks in words/);
  });

  it("reads the work item it is open on from Rovo's context", () => {
    expect(keyFromContext(onItem("MOC-13"))).toBe("MOC-13");
    expect(keyFromContext({})).toBe("");
    expect(keyFromContext({ context: { jira: { issueKey: 7 } } })).toBe("");
  });

  it("checks the change on the open MOC work item when no key is typed: BLOCK 10.80 vs 10.00 barg", async () => {
    const r = (await checkChange(onItem("MOC-13"))) as { verdict: string; headline: string; missingData: string[] };
    expect(r.verdict).toBe("BLOCK");
    expect(r.headline).toBe("P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.");
    expect(r.missingData).toEqual([]);
    expect(read).toHaveBeenCalledWith("MOC-13", "user");
  });

  it("refuses a work item outside the MOC project, typed or open, before anything is read, recorded or posted", async () => {
    for (const call of [
      () => checkChange(onItem("OPS-4")),
      () => explainVerdict(onItem("OPS-4")),
      () => postVerdictComment(onItem("OPS-4")),
      () => postVerdictComment({ issueKey: "MOX-13", ...onItem("MOC-13") }),
    ]) {
      const r = (await call()) as { error?: string };
      expect(r.error).toMatch(/is not a MOC work item/);
    }
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("posts the verdict with its arithmetic as a comment, as the user, and records the run", async () => {
    const r = (await postVerdictComment(onItem("MOC-13"))) as { outcome: string; verdict: string; commentId: string };
    expect(r).toMatchObject({ outcome: "POSTED", verdict: "BLOCK", commentId: "10500" });
    const [path, init] = post.mock.calls[0]! as [{ value: string }, { method: string; as: string; body: { body: unknown } }];
    expect(path.value).toBe("/rest/api/3/issue/MOC-13/comment");
    expect(init).toMatchObject({ method: "POST", as: "user" });
    const adf = JSON.stringify(init.body.body);
    expect(adf).toContain("BLOCK");
    expect(adf).toContain("10.7968 barg");
    expect(save.mock.calls[0]![0]).toMatchObject({ issueKey: "MOC-13", surface: "verdict-comment", status: "BLOCK" });
  });

  it("reports a refused comment as an error, never as posted", async () => {
    post.mockRejectedValueOnce(new Error("HTTP 403"));
    expect(await postVerdictComment(onItem("MOC-13"))).toEqual({ outcome: "ERROR", error: "HTTP 403" });
  });
});

describe("missing data", () => {
  it("lists what each NEEDS_DATA check still needs", async () => {
    const { missingData } = await import("../backend/core/comment.ts");
    const { checkRaw } = await import("../backend/core/run.ts");
    const { loadPlant } = await import("../backend/core/plant.ts");
    const a = checkRaw("MOC-7", { assetTag: "E-101", type: "temporary", newSpec: { notes: "bypass" } }, loadPlant());
    expect(a.status).toBe("NEEDS_DATA");
    expect(missingData(a).length).toBeGreaterThan(0);
    expect(missingData(a).every((m) => /^C\d|^INPUT/.test(m))).toBe(true);
  });
});
