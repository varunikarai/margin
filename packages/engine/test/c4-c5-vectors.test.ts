import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Change, type Check, type EngineConfig, type Equipment, C3, C4, C5, C6, EngineInputError } from "../src/index.ts";

interface Vector {
  id: string;
  description: string;
  config: EngineConfig;
  plant: Equipment[];
  change: Change;
  expected: { status: string; rejected?: boolean; estimate?: boolean; arithmeticContains?: string; notes?: number; outputs?: Record<string, { value: number; unit: string }> };
}

function load(name: string) {
  const file = fileURLToPath(new URL(`../../../test-vectors/${name}`, import.meta.url));
  return JSON.parse(readFileSync(file, "utf8")) as { formulaVersion: string; vectors: Vector[] };
}

function suite(title: string, file: string, check: Check) {
  const doc = load(file);
  describe(title, () => {
    it("targets the current formula version", () => {
      expect(doc.formulaVersion).toBe(check.version);
    });
    for (const v of doc.vectors) {
      it(`${v.id}: ${v.description}`, () => {
        expect(check.appliesTo(v.change, v.plant)).toBe(true);
        if (v.expected.rejected) {
          // Refused as input: the whole verdict shows NEEDS_DATA on the input.
          expect(v.expected.status).toBe("NEEDS_DATA");
          expect(() => check.run(v.change, v.plant, v.config)).toThrow(EngineInputError);
          return;
        }
        const r = check.run(v.change, v.plant, v.config);
        expect(r.status).toBe(v.expected.status);
        if (v.expected.estimate !== undefined) expect(r.estimate).toBe(v.expected.estimate);
        if (v.expected.arithmeticContains) expect(r.arithmetic.join("\n")).toContain(v.expected.arithmeticContains);
        if (v.expected.notes !== undefined) expect(r.notes).toHaveLength(v.expected.notes);
        for (const [name, want] of Object.entries(v.expected.outputs ?? {})) {
          const got = r.outputs[name];
          expect(got?.unit).toBe(want.unit);
          expect(Math.abs(got!.value - want.value)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(want.value)));
        }
        expect(r.arithmetic.length).toBeGreaterThan(0);
        expect(r.arithmetic.join(" ") + r.notes.join(" ")).not.toMatch(/burst|rupture|explo/i);
      });
    }
  });
}

suite("C3 shared test vectors", "c3-setpoints.json", C3);
suite("C4 shared test vectors", "c4-clock.json", C4);
suite("C5 shared test vectors", "c5-relief.json", C5);
suite("C6 shared test vectors", "c6-thermal.json", C6);
