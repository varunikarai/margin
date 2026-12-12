import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

// check_pressure_change and check_line_change run the same handler as check_change
// (check-change-fn); only the inputs the manifest declares for each differ.
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));

import { checkChange } from "../backend/action.ts";
import { BLOCKABLE_FIELD, PROPOSAL_FIELDS } from "../backend/core/proposal.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { saveRecord } from "../backend/store.ts";

const read = vi.mocked(readChangeProperty);
const save = vi.mocked(saveRecord);

beforeEach(() => {
  read.mockReset();
  save.mockReset();
  save.mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

type Inputs = Record<string, { type: string; required: boolean; description: string }>;
interface Action {
  key: string;
  function: string;
  description: string;
  inputs: Inputs;
}
const manifest = parse(readFileSync(new URL("../manifest.yml", import.meta.url), "utf8")) as {
  modules: { action: Action[]; "rovo:skill": { dependencies: { tools: string[] } }[]; "rovo:mcp": { tools: string[] }[] };
};
const action = (key: string) => manifest.modules.action.find((a) => a.key === key)!;
const CHECK_TOOLS = ["check_change", "check_pressure_change", "check_line_change"];
const COMMON = ["issueKey", "assetTag", "changeType", "expiry", "description"];

describe("the three check tools in the manifest", () => {
  it("run the same function and stay within Forge's ten inputs per action", () => {
    for (const key of CHECK_TOOLS) {
      expect(action(key).function).toBe("check-change-fn");
      expect(Object.keys(action(key).inputs).length).toBeLessThanOrEqual(10);
      expect(action(key).description.length).toBeLessThanOrEqual(255);
    }
  });

  it("between them declare every input the handler reads, each once outside the common five, with its type", () => {
    const declared = CHECK_TOOLS.flatMap((k) => Object.keys(action(k).inputs).filter((i) => !COMMON.includes(i)));
    const handled = [...PROPOSAL_FIELDS.map((f) => f.key), BLOCKABLE_FIELD.key];
    // Forge takes ten inputs a tool and check_change has its ten: this one is given in the panel, then checked by issueKey.
    const panelOnly = ["flowAtRelievingPressureM3h"];
    expect([...declared, ...panelOnly].sort()).toEqual([...handled].sort());
    for (const key of CHECK_TOOLS) {
      for (const c of COMMON) expect(action(key).inputs[c]).toMatchObject({ type: "string", required: false });
      for (const [name, i] of Object.entries(action(key).inputs)) {
        if (COMMON.includes(name)) continue;
        expect(i.type).toBe(name === "canBeBlockedIn" ? "boolean" : "number");
      }
    }
    expect(Object.keys(action("check_pressure_change").inputs)).toEqual([
      ...COMMON,
      "operatingPressureMaxBarg",
      "alarmHighBarg",
      "tripHighHighBarg",
      "designPressureBarg",
      "setPressureBarg",
    ]);
    expect(Object.keys(action("check_line_change").inputs)).toEqual([...COMMON, "canBeBlockedIn", "blockedInPressureBarg", "maxTemperatureC"]);
  });

  it("are tools of the skill and of the MCP server", () => {
    for (const key of CHECK_TOOLS) {
      expect(manifest.modules["rovo:skill"][0]!.dependencies.tools).toContain(key);
      expect(manifest.modules["rovo:mcp"][0]!.tools).toContain(key);
    }
  });

  it("are listed in SKILL.md's input table with exactly the inputs the manifest declares", () => {
    const skill = readFileSync(new URL("../skills/review-plant-change/SKILL.md", import.meta.url), "utf8");
    for (const key of CHECK_TOOLS) {
      const row = skill.split("\n").find((l) => l.startsWith(`| \`${key}\` |`));
      expect(row, key).toBeDefined();
      const named = new Set([...row!.split("|")[2]!.matchAll(/`([A-Za-z][A-Za-z0-9]*)`/g)].map((m) => m[1]!).filter((n) => !CHECK_TOOLS.includes(n) && n !== "permanent" && n !== "temporary"));
      expect([...named].sort(), key).toEqual(Object.keys(action(key).inputs).sort());
    }
    expect(skill).toContain("→ `check_pressure_change`");
    expect(skill).toContain("→ `check_line_change`");
  });
});

describe("check_pressure_change inputs", () => {
  it("reach C3: a relief set pressure above design is BLOCK with the order arithmetic", async () => {
    const out = (await checkChange({ assetTag: "PSV-101", setPressureBarg: 10.5 })) as { verdict: string; checks: { check: string; status: string; arithmetic: string[] }[] };
    expect(out.verdict).toBe("BLOCK");
    const c3 = out.checks.find((c) => c.check === "C3")!;
    expect(c3.status).toBe("BLOCK");
    expect(c3.arithmetic.join("\n")).toContain("relief set 10.500 barg > design 10.000 barg");
  });

  it("reach C3: an alarm moved above its trip is out of order", async () => {
    expect(await checkChange({ assetTag: "V-201", alarmHighBarg: 12.5 })).toMatchObject({ verdict: "BLOCK", headline: "V-201: C3 protection layers out of order." });
  });
});

describe("check_line_change inputs", () => {
  it("reach C6: L-101 closed in at both ends still BLOCKs at 36.82 barg", async () => {
    const out = (await checkChange({ assetTag: "L-101", canBeBlockedIn: true })) as { verdict: string; headline: string; checks: { check: string; status: string }[] };
    expect(out.verdict).toBe("BLOCK");
    expect(out.headline).toContain("36.82 barg");
    expect(out.checks.find((c) => c.check === "C6")!.status).toBe("BLOCK");
  });

  it("refuse a highest temperature below the closed-in one", async () => {
    expect(await checkChange({ assetTag: "L-101", canBeBlockedIn: true, maxTemperatureC: 20 })).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
  });
});

describe("the refusals check_change makes hold for the new tools", () => {
  it("MOC keys only, before any read", async () => {
    expect(await checkChange({ issueKey: "MOX-1", alarmHighBarg: 9.5 })).toEqual({
      verdict: "ERROR",
      error: "MOX-1 is not a MOC work item. Margin's tools take MOC keys only, for example MOC-3.",
      allowedOnApproval: false,
    });
    expect(await checkChange({ issueKey: "HR-5", canBeBlockedIn: true })).toMatchObject({ verdict: "ERROR", error: expect.stringContaining("MOC keys only") });
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("a permanent change with only a description sets no design value", async () => {
    for (const assetTag of ["E-101", "L-101"]) {
      expect(await checkChange({ assetTag, description: "raise the alarm to 9.5 barg" })).toMatchObject({
        verdict: "ERROR",
        error: expect.stringContaining("the change sets no design value"),
        allowedOnApproval: false,
      });
    }
  });
});
