import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Change, type Equipment, C1, DEFAULT_CONFIG } from "../src/index.ts";
import { sameValue } from "../src/checks/c1-rik.ts";

const pump = (design: Equipment["design"]): Equipment => ({ tag: "P-1", kind: "pump", design });
const mm = (value: number) => ({ value, unit: "mm", source: "VENDOR" as const });
const change = (newSpec: Record<string, unknown>, extra: Partial<Change> = {}): Change => ({
  id: "T",
  assetTag: "P-1",
  type: "permanent",
  oldSpec: {},
  newSpec,
  ...extra,
});
const run = (c: Change, p: Equipment) => C1.run(c, [p], DEFAULT_CONFIG);

const diameter = fc.double({ min: 10, max: 2000, noNaN: true });

describe("C1 properties", () => {
  it("re-fitting exactly the design value is always a replacement in kind", () => {
    fc.assert(
      fc.property(diameter, (d) => {
        expect(run(change({ impellerDiameter: mm(d) }), pump({ impellerDiameter: mm(d) })).status).toBe("PASS");
      }),
    );
  });

  it("any real change to a design value needs MOC", () => {
    fc.assert(
      fc.property(diameter, fc.double({ min: 1e-6, max: 0.5, noNaN: true }), fc.boolean(), (d, rel, up) => {
        const next = up ? d * (1 + rel) : d * (1 - rel);
        expect(run(change({ impellerDiameter: mm(next) }), pump({ impellerDiameter: mm(d) })).status).toBe("NEEDS_MOC");
      }),
    );
  });

  it("the requester's label never changes the verdict", () => {
    fc.assert(
      fc.property(fc.string(), diameter, (label, d) => {
        const p = pump({ impellerDiameter: mm(240) });
        const plain = run(change({ impellerDiameter: mm(d) }), p).status;
        const labelled = run(change({ impellerDiameter: mm(d) }, { summary: `like-for-like ${label}` }), p).status;
        expect(labelled).toBe(plain);
      }),
    );
  });

  it("a temporary change is never a replacement in kind", () => {
    fc.assert(
      fc.property(diameter, (d) => {
        const r = run(change({ impellerDiameter: mm(d) }, { type: "temporary" }), pump({ impellerDiameter: mm(d) }));
        expect(r.status).toBe("NEEDS_MOC");
      }),
    );
  });

  it("an unclassified new field with no old value needs data, not a pass", () => {
    expect(run(change({ coatingSpec: "PTFE" }), pump({})).status).toBe("NEEDS_DATA");
  });

  it("administrative fields alone never trigger MOC", () => {
    const r = run(change({ supplier: "B", purchaseOrder: "PO-2" }, { oldSpec: { supplier: "A" } }), pump({}));
    expect(r.status).toBe("PASS");
  });

  it("an administrative field with no old value prints \"not on record\", never \"undefined\"", () => {
    const r = run(change({ notes: "re-tagged", supplier: "B" }, { oldSpec: { supplier: "A" } }), pump({}));
    expect(r.status).toBe("PASS");
    expect(r.arithmetic).toContain('notes: not on record → "re-tagged"  (administrative, ignored)');
    expect(r.arithmetic).toContain('supplier: "A" → "B"  (administrative, ignored)');
    expect(r.arithmetic.join("\n")).not.toMatch(/undefined/);
  });

  it("the plant record outranks the change's oldSpec: an oldSpec equal to the new value cannot hide a difference", () => {
    fc.assert(
      fc.property(diameter, fc.double({ min: 1e-6, max: 0.5, noNaN: true }), (d, rel) => {
        const next = mm(d * (1 + rel));
        const r = run(change({ impellerDiameter: next }, { oldSpec: { impellerDiameter: next } }), pump({ impellerDiameter: mm(d) }));
        expect(r.status).toBe("NEEDS_DATA");
        expect(r.arithmetic[0]).toMatch(/^impellerDiameter: old value .* in the change disagrees with .* on the plant record$/);
      }),
    );
  });

  it("an oldSpec that agrees with the record changes nothing", () => {
    fc.assert(
      fc.property(diameter, (d) => {
        const p = pump({ impellerDiameter: mm(d) });
        const agreeing = run(change({ impellerDiameter: mm(d) }, { oldSpec: { impellerDiameter: { value: d / 1000, unit: "m", source: "USER" as const } } }), p);
        expect(agreeing.status).toBe("PASS");
        expect(agreeing.inputs["impellerDiameter"]!.source).toBe("VENDOR");
      }),
    );
  });

  it("a disagreeing oldSpec gives NEEDS_DATA even on a temporary change", () => {
    const r = run(change({ speed: { value: 3500, unit: "rpm" } }, { type: "temporary", oldSpec: { speed: { value: 3500, unit: "rpm" } } }), pump({ speed: { value: 2950, unit: "rpm", source: "VENDOR" } }));
    expect(r.status).toBe("NEEDS_DATA");
  });

  it("an oldSpec only fills a gap in the record, and is shown as user-given", () => {
    const r = run(change({ sealType: "single" }, { oldSpec: { sealType: "single" } }), pump({}));
    expect(r.status).toBe("PASS");
    expect(r.textInputs!["sealType"]).toEqual({ value: "single", source: "USER", ref: "old value given in the change, not on the plant record" });
    expect(r.notes).toContain('sealType: old value "single" is user-given (from the change), not on the plant record.');
  });

  it("inherited names (constructor, toString, valueOf, …) are unknown fields like any other", () => {
    for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf"]) {
      const r = run(change({ [name]: "single" }), pump({}));
      expect(r.status, name).toBe("NEEDS_DATA");
      expect(r.arithmetic, name).toEqual([`${name}: new value "single", no old value on record`]);
      expect(r.textInputs, name).toEqual({ [`${name}.new`]: { value: "single" } });
    }
  });

  it("the same length in different units compares equal; different dimensions never do", () => {
    expect(sameValue({ value: 0.24, unit: "m" }, { value: 240, unit: "mm" })).toBe(true);
    expect(sameValue({ value: 10, unit: "barg" }, { value: 10, unit: "m" })).toBe(false);
  });

  it("text compares after trimming", () => {
    expect(sameValue(" JC-5610-A ", "JC-5610-A")).toBe(true);
    expect(sameValue("JC-5610-A", "JC-5610-B")).toBe(false);
  });
});
