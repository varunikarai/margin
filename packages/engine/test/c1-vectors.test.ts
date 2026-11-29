import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Change, type EngineConfig, type Equipment, C1 } from "../src/index.ts";

interface Vector {
  id: string;
  description: string;
  config: EngineConfig;
  plant: Equipment[];
  change: Change;
  expected: { status: string };
}

const file = fileURLToPath(new URL("../../../test-vectors/c1-rik.json", import.meta.url));
const doc = JSON.parse(readFileSync(file, "utf8")) as { formulaVersion: string; vectors: Vector[] };

describe("C1 shared test vectors", () => {
  it("targets the current formula version", () => {
    expect(doc.formulaVersion).toBe(C1.version);
  });

  for (const v of doc.vectors) {
    it(`${v.id}: ${v.description}`, () => {
      expect(C1.appliesTo(v.change, v.plant)).toBe(true);
      const r = C1.run(v.change, v.plant, v.config);
      expect(r.status).toBe(v.expected.status);
      expect(r.estimate).toBe(false);
      expect(r.arithmetic.length).toBeGreaterThan(0);
    });
  }
});
