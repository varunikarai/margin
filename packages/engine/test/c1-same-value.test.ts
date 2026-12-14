/**
 * When do two specification values count as the same? C1 turns on this, and
 * the vectors only reach its plain cases.
 */
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, C1, DEFAULT_CONFIG, EngineInputError } from "../src/index.ts";
import { sameValue } from "../src/checks/c1-rik.ts";

const m = (value: unknown, unit: unknown) => ({ value, unit });

describe("C1 sameValue", () => {
  it("compares quantities in SI, within one part in 10^9 of the larger", () => {
    expect(sameValue(m(240, "mm"), m(0.24, "m"))).toBe(true);
    expect(sameValue(m(1e9, "mm"), m(1e9 + 0.5, "mm"))).toBe(true);
    expect(sameValue(m(1e9, "mm"), m(1e9 + 2, "mm"))).toBe(false);
    expect(sameValue(m(1e9 + 2, "mm"), m(1e9, "mm"))).toBe(false);
    expect(sameValue(m(0, "m"), m(0, "mm"))).toBe(true);
    expect(sameValue(m(-5, "m"), m(5, "m"))).toBe(false);
  });

  it("never matches across dimensions, even when the SI numbers are equal", () => {
    expect(sameValue(m(5, "m"), m(5, "kg/m3"))).toBe(false);
    expect(sameValue(m(0, "m"), m(0, "kg/m3"))).toBe(false);
  });

  it("with a unit it does not know, only the same number in the same unit is the same", () => {
    expect(sameValue(m(5, "furlong"), m(5, "furlong"))).toBe(true);
    expect(sameValue(m(5, "furlong"), m(6, "furlong"))).toBe(false);
    expect(sameValue(m(5, "furlong"), m(5, "cubit"))).toBe(false);
  });

  it("compares bare numbers, text and structures by what they say", () => {
    expect(sameValue(1e9, 1e9 + 0.5)).toBe(true);
    expect(sameValue(1e9, 1e9 + 2)).toBe(false);
    expect(sameValue(1e9 + 2, 1e9)).toBe(false);
    expect(sameValue(0, 0)).toBe(true);
    expect(sameValue(-5, 5)).toBe(false);
    expect(sameValue(" CS ", "CS")).toBe(true);
    expect(sameValue("CS", "SS316")).toBe(false);
    expect(sameValue(5, "5")).toBe(false);
    expect(sameValue("5", 5)).toBe(false);
    expect(sameValue(true, false)).toBe(false);
    expect(sameValue(["fire"], ["fire"])).toBe(true);
    expect(sameValue(m("5", "m"), m("5", "m"))).toBe(true);
    expect(sameValue(m("5", "m"), m(5, "m"))).toBe(false);
    expect(sameValue(m(5, "m"), null)).toBe(false);
    expect(sameValue(null, m(5, "m"))).toBe(false);
  });
});

describe("what C1 writes down", () => {
  const plant: Equipment[] = [{ tag: "P-1", kind: "pump", design: { impellerDiameter: { value: 240, unit: "mm", source: "VENDOR" }, supplier: "Acme" as never } }];
  const run = (c: Partial<Change>) => C1.run({ id: "c", assetTag: "P-1", type: "permanent", oldSpec: {}, newSpec: {}, ...c }, plant, DEFAULT_CONFIG);
  const mm = (value: number) => ({ value, unit: "mm", source: "VENDOR" as const });

  it("lists an administrative field only when it changes", () => {
    const listed = (newSpec: Change["newSpec"]) => run({ newSpec }).arithmetic.filter((l) => l.includes("administrative"));
    expect(listed({ supplier: "Acme" })).toEqual([]);
    expect(listed({ supplier: " Bolt " })).toEqual(['supplier: "Acme" → "Bolt"  (administrative, ignored)']);
    expect(listed({ notes: "new seal" })).toEqual(['notes: not on record → "new seal"  (administrative, ignored)']);
  });

  it("marks an old value that disagrees with the record as given by the person, whatever source it claims", () => {
    const r = run({ oldSpec: { impellerDiameter: mm(250) }, newSpec: { impellerDiameter: mm(240) } });
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.inputs["impellerDiameter.given"]).toMatchObject({ value: 250, source: "USER" });
  });

  it("says the requester's like-for-like label decided nothing, and only then", () => {
    const said = (summary?: string) => run({ ...(summary ? { summary } : {}), newSpec: { impellerDiameter: mm(260) } }).notes.some((n) => n.startsWith("Requester's label"));
    expect(said("Like for like impeller")).toBe(true);
    expect(said("Bigger impeller")).toBe(false);
    expect(said()).toBe(false);
  });

  it("refuses equipment that is not in the plant model", () => {
    expect(() => run({ assetTag: "P-9" })).toThrow(EngineInputError);
  });
});
