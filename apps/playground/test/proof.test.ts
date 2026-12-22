import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type BenchCase } from "../../../benchmark/gates.ts";
import { runGates, tally } from "../../../benchmark/score.ts";
import { DEMO_CHANGES, PLANT, fromHash, initialState, run } from "../src/model.ts";
import { plainWords } from "../src/plain.ts";
import { CASES, type GateId, PUBLISHED, caseTitle, matchesPublished, runProof, runPublished } from "../src/proof.ts";
import { VIEWS, accidentsBlock, testBlock, verdictBlock, viewOf } from "../src/view.ts";

const root = new URL("../../../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
const proof = runProof();
const IDS: GateId[] = ["status-only", "checklist", "margin"];

describe("the 42-case test on the page", () => {
  it("runs every case in the benchmark, once", () => {
    const file = JSON.parse(read("benchmark/cases.json")).cases as BenchCase[];
    expect(CASES.map((c) => c.id).sort()).toEqual(file.map((c) => c.id).sort());
    expect(proof.sizes).toEqual({ refuse: 17, data: 8, safe: 17 });
  });

  it("scores each gate as the benchmark's own scorer does", () => {
    const rows = runGates([...CASES]);
    for (const id of IDS) {
      const t = tally(rows, id);
      expect(proof.scores[id]).toEqual({ wronglyApproved: t.falseApprovals, withoutData: t.throughWithoutData, wronglyRefused: t.falseRefusals, right: t.correct });
    }
  });

  it("the counts it calls published are the ones on benchmark/RESULTS.md", () => {
    const page = read("benchmark/RESULTS.md").replaceAll("*", "");
    const names: Record<GateId, string> = { "status-only": "Status-only", checklist: "Checklist", margin: "Margin" };
    for (const id of IDS) {
      const cells = page.split("\n").find((l) => l.startsWith(`| ${names[id]} |`))!.split("|").map((x) => x.trim());
      expect({ wronglyApproved: +cells[2]!, withoutData: +cells[3]!, wronglyRefused: +cells[4]!, right: parseInt(cells[6]!, 10) }).toEqual(PUBLISHED[id]);
    }
    expect(matchesPublished(proof)).toBe(true);
    expect(matchesPublished(runProof(CASES.slice(1)))).toBe(false);
  });

  it("shows no result before a run, and Margin's own misses after one", () => {
    const before = testBlock(proof);
    expect(before).toContain("Run all 42");
    expect(before).not.toMatch(/is-right|is-wrong|Where Margin is wrong/);
    const after = testBlock(proof, 7);
    expect(after).toContain("Margin made the right decision on 40 of 42.");
    const misses = after.slice(after.indexOf("Where Margin is wrong"));
    expect(misses).toContain("PUB-03");
    expect(misses).toContain("CON-10");
    expect(misses.match(/class="miss"/g)).toHaveLength(2);
  });

  it("names the change, not the accident, in a list title", () => {
    expect(caseTitle(CASES.find((c) => c.id === "PUB-01")!)).toMatch(/^Williams Geismar \(2001\): /);
  });
});

describe("the published changes on the page", () => {
  const list = runPublished();

  it("get the verdicts the replay fixture records", () => {
    const fixture = JSON.parse(read("replay/real-cases.json")).cases as { id: string; expected: { status: string } }[];
    expect(list).toHaveLength(fixture.length);
    for (const c of fixture) expect(list.find((x) => x.id === c.id)!.status).toBe(c.expected.status);
  });

  it("the summary is what the engine says: one stopped, two to review, one missed", () => {
    expect(list.filter((x) => !x.allowed)).toHaveLength(1);
    expect(list.filter((x) => x.status === "NEEDS_MOC")).toHaveLength(2);
    expect(list.filter((x) => x.status === "PASS")).toHaveLength(1);
    expect(accidentsBlock(list)).toContain("It stops one, sends two to review and misses one.");
  });
});

describe("the verdict in plain words", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const say = (hash: string) => plainWords(run(fromHash(hash), now), PLANT);

  it("says what could happen, what the limit is and what Margin does", () => {
    expect(say("#demo=change-1")).toContain("push 10.80 bar into the heat exchanger E-101, which is built for 10.00. Margin refuses the change.");
    expect(say("#demo=change-2")).toContain("push 10.80 bar into the heat exchanger E-102, which is built for 16.00. It can go on to a person's review.");
    expect(say("#demo=change-8&approved=change-4")).toBe(
      "With both changes in place, the pump could push 10.24 bar into the heat exchanger E-101, which is built for 10.00. Margin refuses the change.",
    );
    expect(say("#demo=change-7")).toContain("reach 36.82 bar in the pipe section L-101, which is built for 10.00.");
    expect(say("#demo=change-5")).toBe("The approved time for this temporary change has run out. Margin refuses the change.");
  });

  it("never says a refused change can go on, or an allowed one is refused", () => {
    for (const d of DEMO_CHANGES) {
      const a = run({ ...initialState(), mode: "demo", demo: d.slot }, now);
      expect(/can go (on|ahead)/.test(plainWords(a, PLANT))).toBe(a.allowed);
      expect(/refuses/.test(plainWords(a, PLANT))).toBe(!a.allowed);
    }
  });

  it("a refusal is never explained by a limit that holds", () => {
    const a = run(fromHash("#demo=change-1"), now);
    expect(plainWords({ ...a, limits: a.limits.map((l) => ({ ...l, exceeded: false })) }, PLANT)).toBe("Margin refuses the change.");
  });

  it("comes before the engine's own headline, which stays on the page", () => {
    const html = verdictBlock(run(fromHash("#demo=change-1"), now));
    expect(html.indexOf('class="plain"')).toBeLessThan(html.indexOf('class="headline"'));
    expect(html).toContain("C2 10.80 barg ≥ E-101 design pressure 10.00 barg.");
  });
});

describe("the three views", () => {
  it("each link opens its own view", () => {
    for (const v of VIEWS) expect(viewOf(v.hash)).toBe(v.id);
    expect(viewOf("#pump=P-101")).toBe("change");
    expect(viewOf("")).toBe("change");
  });
});
