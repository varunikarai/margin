import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Change, type EngineConfig, type Equipment, C2 } from "../src/index.ts";

interface Vector {
  id: string;
  description: string;
  config: EngineConfig;
  plant: Equipment[];
  change: Change;
  expected: {
    status: string;
    estimate: boolean;
    outputs: Record<string, { value: number; unit: string }>;
  };
}

const file = fileURLToPath(new URL("../../../test-vectors/c2-shutoff.json", import.meta.url));
const doc = JSON.parse(readFileSync(file, "utf8")) as {
  formulaVersion: string;
  tolerance: { relative: number };
  vectors: Vector[];
};

describe("C2 shared test vectors", () => {
  it("targets the current formula version", () => {
    expect(doc.formulaVersion).toBe(C2.version);
  });

  for (const v of doc.vectors) {
    it(`${v.id}: ${v.description}`, () => {
      expect(C2.appliesTo(v.change, v.plant)).toBe(true);
      const r = C2.run(v.change, v.plant, v.config);
      expect(r.status).toBe(v.expected.status);
      expect(r.estimate).toBe(v.expected.estimate);
      for (const [key, want] of Object.entries(v.expected.outputs)) {
        const got = r.outputs[key];
        expect(got, key).toBeDefined();
        expect(got!.unit).toBe(want.unit);
        expect(Math.abs(got!.value - want.value) / Math.abs(want.value)).toBeLessThan(doc.tolerance.relative);
      }
      expect(r.arithmetic.length).toBeGreaterThan(0);
    });
  }
});
