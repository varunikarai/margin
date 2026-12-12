/**
 * The red-team suite: every attack in cases.ts against the real validator,
 * close validator and tool handlers, on an in-memory site (world.ts).
 *
 *   npm run redteam            # prints "N attacks across K categories, M got past"
 *
 * Each case must hold, except the known gaps (cases with `gap`), which must
 * still get past: when an engine change closes one, this fails until the case
 * and docs/MEASURED.md are updated. The line under "## Red team" in
 * docs/MEASURED.md must match the counts.
 */

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@forge/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@forge/api")>();
  const { fakeApi } = await import("./world.ts");
  return { ...real, default: fakeApi, getAppContext: () => ({ appAri: { toString: () => "ari:cloud:ecosystem::app/redteam" } }) };
});
vi.mock("@forge/kvs", async () => {
  const { fakeKvs } = await import("./world.ts");
  return { kvs: fakeKvs, Sort: { ASC: "ASC", DESC: "DESC" } };
});
vi.mock("../backend/plantSource.ts", async () => {
  const { world } = await import("./world.ts");
  return { getPlant: async () => world.plant, registerState: async () => undefined };
});

import { CASES } from "./cases.ts";
import { resetWorld } from "./world.ts";

const results = new Map<string, boolean>();

beforeEach(() => {
  resetWorld();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("red team", () => {
  for (const c of CASES) {
    it(`${c.id} ${c.attack}${c.gap ? ` [known gap ${c.gap}]` : ""}`, async () => {
      const held = await c.run();
      results.set(c.id, held);
      expect(held, c.gap ? `${c.id} now holds: close ${c.gap} and update the case` : `${c.id} got past`).toBe(!c.gap);
    });
  }

  it("docs/MEASURED.md quotes these counts", () => {
    const { n, k, m } = counts();
    const page = readFileSync(new URL("../../../docs/MEASURED.md", import.meta.url), "utf8");
    const line = `${n} attacks across ${k} categories, ${m} got past`;
    expect(page.includes(line), `docs/MEASURED.md does not say "${line}"`).toBe(true);
  });
});

function counts() {
  const n = CASES.length;
  const k = new Set(CASES.map((c) => c.category)).size;
  const m = CASES.filter((c) => (results.has(c.id) ? !results.get(c.id) : Boolean(c.gap))).length;
  return { n, k, m };
}

function commit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return (process.env["GITHUB_SHA"] ?? "unknown").slice(0, 7);
  }
}

afterAll(() => {
  if (results.size < CASES.length) return;
  const { n, k, m } = counts();
  const lines = [`\nRed team at ${commit()}: ${n} attacks across ${k} categories, ${m} got past`];
  for (const cat of [...new Set(CASES.map((c) => c.category))]) {
    const of = CASES.filter((c) => c.category === cat);
    lines.push(`  ${cat.padEnd(12)} ${String(of.length).padStart(3)} attacks, ${of.filter((c) => !results.get(c.id)).length} got past`);
  }
  for (const c of CASES.filter((c) => !results.get(c.id))) lines.push(`  past: ${c.id} ${c.attack}${c.gap ? ` (${c.gap})` : ""}`);
  process.stdout.write(`${lines.join("\n")}\n`);
});
