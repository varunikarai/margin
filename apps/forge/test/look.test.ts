import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { assess } from "../backend/core/verdict.ts";
import { SOURCE_LOOK, STATUS, STATUS_ORDER, approvalText, helpFor, plainError, tally, utc } from "../src/frontend/look.ts";

const now = new Date("2026-12-04T00:00:00Z");
const limitsOf = (slot: string) =>
  assess(parseChange("X", DEMO_CHANGES.find((d) => d.slot === slot)!.change), loadPlant(), now).limits;

describe("one status vocabulary for every surface", () => {
  it("uses the glance's appearances for the four codes, worst first", () => {
    expect(STATUS_ORDER).toEqual(["BLOCK", "NEEDS_DATA", "NEEDS_MOC", "PASS"]);
    // Same mapping as glanceStatus in backend/resolvers.ts.
    expect(Object.fromEntries(STATUS_ORDER.map((s) => [s, STATUS[s].appearance]))).toEqual({
      PASS: "success",
      NEEDS_MOC: "inprogress",
      NEEDS_DATA: "moved",
      BLOCK: "removed",
    });
    for (const s of STATUS_ORDER) expect(STATUS[s].label).toBe(s);
  });

  it("bolds exactly the two statuses that refuse approval", () => {
    expect(STATUS_ORDER.filter((s) => STATUS[s].isBold)).toEqual(["BLOCK", "NEEDS_DATA"]);
  });

  it("says approval in the glance's words", () => {
    expect(approvalText(true)).toBe("may be approved");
    expect(approvalText(false)).toBe("approval refused");
  });

  it("tallies statuses worst first and ignores rows with no verdict", () => {
    expect(tally(["PASS", "BLOCK", null, "BLOCK", undefined, "NEEDS_MOC"])).toEqual([
      { status: "BLOCK", count: 2 },
      { status: "NEEDS_DATA", count: 0 },
      { status: "NEEDS_MOC", count: 1 },
      { status: "PASS", count: 1 },
    ]);
    expect(tally([]).every((t) => t.count === 0)).toBe(true);
  });

  it("formats times as UTC and says so when there is none", () => {
    expect(utc("2026-12-04T09:30:12.000Z")).toBe("2026-12-04 09:30 UTC");
    expect(utc(undefined)).toBe("at an unknown time");
    expect(utc(null)).toBe("at an unknown time");
    expect(utc("2026")).toBe("at an unknown time");
  });
});

describe("help for the numbers", () => {
  it("explains barg, shutoff, design pressure and the impeller for a C2 gauge", () => {
    const terms = helpFor(limitsOf("change-1")).map((l) => l.term);
    expect(terms).toEqual(["barg", "Pump shutoff pressure", "Design pressure", "Why a bigger impeller or a faster pump matters"]);
  });

  it("is one sentence or two per term, not a wall of text", () => {
    for (const l of helpFor(limitsOf("change-1"))) expect(l.text.length).toBeLessThan(200);
  });

  it("the impeller line's 17% is the affinity law on 240 to 260 mm", () => {
    const line = helpFor(limitsOf("change-1")).find((l) => l.term.includes("impeller"))!;
    expect(line.text).toContain("for example, 240 mm to 260 mm");
    expect(line.text).toContain("speed");
    expect(Math.round(((260 / 240) ** 2 - 1) * 100)).toBe(17);
    expect(line.text).toContain("17%");
  });

  it("shows nothing when the verdict has no numbers", () => {
    expect(helpFor([])).toEqual([]);
  });

  it("shows only barg when a limit is not from C2", () => {
    expect(helpFor([{ checkId: "C6", name: "trapped liquid", unit: "barg" }]).map((l) => l.term)).toEqual(["barg"]);
  });
});

describe("failures said plainly", () => {
  it("drops the Error prefix and the stack", () => {
    const e = new Error("Jira did not answer");
    expect(plainError(e)).toBe("Jira did not answer");
    expect(plainError("TypeError: x is undefined\n    at f (index.js:1:2)\n    at g (index.js:3:4)")).toBe("x is undefined");
    expect(plainError("Error: Error: nested")).toBe("nested");
  });

  it("never shows a raw object", () => {
    expect(plainError({ code: 500 })).toBe("No reason was given.");
    expect(plainError({ message: "Forge timed out" })).toBe("Forge timed out");
    expect(plainError("[object Object]")).toBe("No reason was given.");
    expect(plainError(undefined)).toBe("No reason was given.");
    expect(plainError("")).toBe("No reason was given.");
  });

  it("keeps the backend's own sentence intact", () => {
    expect(plainError("The check could not run: plant data unreadable")).toBe("The check could not run: plant data unreadable");
  });

  it("cuts a very long message", () => {
    const out = plainError("x".repeat(1000));
    expect(out.length).toBe(240);
    expect(out.endsWith("...")).toBe(true);
  });
});

describe("source lozenges in show the maths", () => {
  // Review finding F5: g = 9.81 showed the "entered" lozenge as if a person typed gravity.
  it("labels a constant as a constant, never as entered", () => {
    expect(SOURCE_LOOK.CONSTANT.text).toBe("constant");
    expect(SOURCE_LOOK.CONSTANT.text).not.toBe(SOURCE_LOOK.USER.text);
    expect(SOURCE_LOOK.CONSTANT.appearance).not.toBe(SOURCE_LOOK.USER.appearance);
    expect(SOURCE_LOOK.USER.text).toBe("entered");
  });
});

describe("every surface uses the shared language", () => {
  const dir = new URL("../src/frontend/", import.meta.url);
  // The UI Kit views still in use. A view moved to Custom UI (ui/src/screens) drops out of these
  // lists; its render tests (test/ui-*.test.tsx) cover the loading line, the failure box and plainError.
  const views = ["margin.tsx", "register.tsx", "parts.tsx"];
  const source = (f: string) => readFileSync(new URL(f, dir), "utf8");

  it("no view keeps its own status colour map", () => {
    for (const f of views) expect(source(f), f).not.toMatch(/NEEDS_DATA:\s*"moved"/);
  });

  it("no view shows a raw error: every caught error goes through plainError", () => {
    for (const f of views) {
      expect(source(f), f).not.toMatch(/String\((e|err)\)/);
      expect(source(f), f).not.toMatch(/err(or)? instanceof Error \? err(or)?\.message/);
    }
  });

  it("every view has a loading line and a failure box", () => {
    for (const f of ["margin.tsx", "register.tsx"]) {
      expect(source(f), f).toMatch(/<Loading /);
      expect(source(f), f).toMatch(/<Failure/);
    }
  });
});

describe("text fields keep every keystroke", () => {
  const dir = new URL("../src/frontend/", import.meta.url);
  // A controlled UI Kit text field (value={...}) sends each keystroke over the bridge and back;
  // typing faster than the round trip drops characters. Found by hand on the register page:
  // a typed four-line CSV arrived as ",".
  it("no view binds a Textfield or TextArea value to state", () => {
    for (const f of ["margin.tsx", "register.tsx"]) {
      const src = readFileSync(new URL(f, dir), "utf8");
      for (const tag of src.match(/<(Textfield|TextArea)\b[^>]*>/g) ?? []) {
        expect(tag, f).not.toMatch(/\svalue=\{/);
      }
    }
  });
  // A placeholder is not a label: a screen reader announces an unnamed field. Found on the register page.
  it("every Textfield and TextArea has a Label pointing at it", () => {
    for (const f of ["margin.tsx", "register.tsx"]) {
      const src = readFileSync(new URL(f, dir), "utf8");
      for (const tag of src.match(/<(Textfield|TextArea)\b[^>]*>/g) ?? []) {
        const id = /\sid=(\{`([^`]+)`\}|"([^"]+)")/.exec(tag);
        expect(id, `${f}: ${tag.slice(0, 60)}`).not.toBeNull();
        const want = id![2] ?? id![3]!;
        expect(src, `${f}: no Label for ${want}`).toContain(id![2] ? `labelFor={\`${want}\`}` : `labelFor="${want}"`);
      }
    }
  });
});
