import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Equipment } from "@margin/engine";
import { loadPlant } from "../backend/core/plant.ts";
import { readRegister, writeRegister } from "../backend/core/registerCsv.ts";
import { checkRaw } from "../backend/core/run.ts";

// Every register an admin can import must leave every check able to run:
// either the import refuses it (with its line), or each demo change gets a
// verdict, never a crash, and a change the clean plant refuses is never
// passed. Each field of the 50-item plant is corrupted in turn, through the
// CSV, the only way data reaches the SQL register.
const demo = JSON.parse(readFileSync(new URL("../../../demo-plant/changes.json", import.meta.url), "utf8")) as {
  now: string;
  changes: { id: string; change: Record<string, unknown> }[];
};
const now = new Date(demo.now);
const plant = loadPlant();

const corruptions = (m: { value: number; unit: string }): [string, unknown][] => [
  ["a yes/no", true],
  ["a length unit", { ...m, unit: "m" }],
  ["a pressure unit", { ...m, unit: "barg" }],
  ["a density unit", { ...m, unit: "kg/m3" }],
  ["a temperature unit", { ...m, unit: "degC" }],
  ["a speed unit", { ...m, unit: "rpm" }],
  ["a negative value", { ...m, value: -Math.abs(m.value) - 1 }],
  ["zero", { ...m, value: 0 }],
];

describe("a register that imports never breaks a check", () => {
  it("refuses at import or gives every demo change a verdict, never a crash or a wrong PASS", () => {
    const base = demo.changes.map((c) => checkRaw(c.id, c.change, plant, now).status);
    let imported = 0;
    let refused = 0;
    const problems: string[] = [];
    for (const e of plant) {
      for (const [field, v] of Object.entries(e.design)) {
        if (typeof v !== "object") continue;
        for (const [what, bad] of corruptions(v)) {
          const edited = plant.map((x) => (x.tag === e.tag ? { ...x, design: { ...x.design, [field]: bad } } : x)) as Equipment[];
          const r = readRegister(writeRegister(edited));
          if (r.errors.length) {
            refused++;
            continue;
          }
          imported++;
          demo.changes.forEach((c, i) => {
            try {
              const s = checkRaw(c.id, c.change, r.items, now).status;
              if (base[i] !== "PASS" && s === "PASS") problems.push(`${c.id} ${base[i]} became PASS with ${e.tag}.${field} as ${what}`);
            } catch (err) {
              problems.push(`${c.id} crashed with ${e.tag}.${field} as ${what}: ${(err as Error).message}`);
            }
          });
        }
      }
    }
    expect(problems).toEqual([]);
    expect(refused).toBeGreaterThan(0);
    expect(imported).toBeGreaterThan(0);
    // About 4.5 s on an idle laptop, so vitest's 5 s limit failed it whenever the machine was busy.
  }, 60_000);
});
