import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Change,
  type Equipment,
  C2,
  DEFAULT_CONFIG,
  EngineInputError,
  estimateShutoffHead,
  evaluate,
  shutoffDischarge,
} from "../src/index.ts";
import { q } from "../src/units.ts";

const g = q(9.81, "m/s2");

// Physically sensible ranges for process pumps.
const suctionBarg = fc.double({ min: 0, max: 50, noNaN: true });
const density = fc.double({ min: 500, max: 1800, noNaN: true });
const head = fc.double({ min: 1, max: 1000, noNaN: true });
const diameterMm = fc.double({ min: 50, max: 800, noNaN: true });

const pMax = (ps: number, rho: number, h: number) =>
  shutoffDischarge({ suctionMax: q(ps, "barg"), density: q(rho, "kg/m3"), g, shutoffHead: q(h, "m") }).si;

describe("C2 physics properties", () => {
  it("shutoff pressure rises with impeller diameter", () => {
    fc.assert(
      fc.property(suctionBarg, density, head, diameterMm, fc.double({ min: 1.001, max: 1.5, noNaN: true }), (ps, rho, h0, d, k) => {
        const hSmall = estimateShutoffHead(q(h0, "m"), q(d, "mm"), q(d, "mm"));
        const hBig = estimateShutoffHead(q(h0, "m"), q(d, "mm"), q(d * k, "mm"));
        return pMax(ps, rho, hBig.si) > pMax(ps, rho, hSmall.si);
      }),
    );
  });

  it("shutoff pressure rises with density and with head", () => {
    fc.assert(
      fc.property(suctionBarg, density, head, fc.double({ min: 1, max: 100, noNaN: true }), (ps, rho, h, dx) => {
        return pMax(ps, rho + dx, h) > pMax(ps, rho, h) && pMax(ps, rho, h + dx) > pMax(ps, rho, h);
      }),
    );
  });

  it("raises one-for-one with suction pressure (dp/dps = 1)", () => {
    fc.assert(
      fc.property(suctionBarg, density, head, fc.double({ min: 0.01, max: 10, noNaN: true }), (ps, rho, h, dps) => {
        const diff = pMax(ps + dps, rho, h) - pMax(ps, rho, h);
        return Math.abs(diff - dps * 1e5) <= 1e-6 * Math.max(1, dps * 1e5);
      }),
    );
  });

  it("identity: the same impeller gives the same head", () => {
    fc.assert(
      fc.property(head, diameterMm, (h0, d) => {
        return estimateShutoffHead(q(h0, "m"), q(d, "mm"), q(d, "mm")).si === q(h0, "m").si;
      }),
    );
  });

  it("scaling: H(kD) = k^2 H(D), and steps compose", () => {
    fc.assert(
      fc.property(head, diameterMm, fc.double({ min: 0.5, max: 1.5, noNaN: true }), fc.double({ min: 0.5, max: 1.5, noNaN: true }), (h0, d, a, b) => {
        const direct = estimateShutoffHead(q(h0, "m"), q(d, "mm"), q(d * a * b, "mm")).si;
        const mid = estimateShutoffHead(q(h0, "m"), q(d, "mm"), q(d * a, "mm"));
        const stepped = estimateShutoffHead(mid, q(d * a, "mm"), q(d * a * b, "mm")).si;
        const expected = q(h0, "m").si * (a * b) ** 2;
        return Math.abs(direct - expected) / expected < 1e-12 && Math.abs(stepped - direct) / direct < 1e-12;
      }),
    );
  });

  it("speed enters squared", () => {
    const h = estimateShutoffHead(q(100, "m"), q(240, "mm"), q(240, "mm"), q(1475, "rpm"), q(2950, "rpm"));
    expect(h.si).toBeCloseTo(400, 9);
  });

  it("rejects physically impossible input", () => {
    expect(() => shutoffDischarge({ suctionMax: q(1, "barg"), density: q(0, "kg/m3"), g, shutoffHead: q(10, "m") })).toThrow(EngineInputError);
    expect(() => shutoffDischarge({ suctionMax: q(1, "barg"), density: q(800, "kg/m3"), g, shutoffHead: q(-1, "m") })).toThrow(EngineInputError);
    expect(() => estimateShutoffHead(q(10, "m"), q(0, "mm"), q(240, "mm"))).toThrow(EngineInputError);
    expect(() => shutoffDischarge({ suctionMax: q(1, "m"), density: q(800, "kg/m3"), g, shutoffHead: q(10, "m") })).toThrow(EngineInputError);
  });
});

function plantWithLimit(limitBarg: number, impellerMaxMm = 270): Equipment[] {
  return [
    {
      tag: "P-1",
      kind: "pump",
      design: {
        suctionPressureMax: { value: 1.5, unit: "barg", source: "DATASHEET" },
        densityMax: { value: 850, unit: "kg/m3", source: "DATASHEET" },
        shutoffHead: { value: 95, unit: "m", source: "VENDOR" },
        impellerDiameter: { value: 240, unit: "mm", source: "VENDOR" },
        impellerDiameterMaxForCasing: { value: impellerMaxMm, unit: "mm", source: "VENDOR" },
      },
      downstream: ["E-1"],
    },
    { tag: "E-1", kind: "exchanger", design: { designPressure: { value: limitBarg, unit: "barg", source: "DATASHEET" } } },
  ];
}

const swap = (mm: number, extra: Record<string, unknown> = {}): Change => ({
  id: "T",
  assetTag: "P-1",
  type: "permanent",
  oldSpec: {},
  newSpec: { impellerDiameter: { value: mm, unit: "mm", source: "USER" }, ...extra },
});

const cfg = { ...DEFAULT_CONFIG, g: { value: 9.81, unit: "m/s2", source: "USER" as const } };

describe("C2 verdict rules", () => {
  it("a result exactly at the limit is BLOCK", () => {
    // vendor head chosen so p_max lands exactly on 9.421575 barg
    const r = C2.run(swap(240), plantWithLimit(9.421575), cfg);
    expect(r.outputs["shutoffDischargePressure"]!.value).toBeCloseTo(9.421575, 9);
    expect(r.status).toBe("BLOCK");
  });

  it("a firm result just below the limit passes", () => {
    const r = C2.run(swap(240), plantWithLimit(9.4216), cfg);
    expect(r.status).toBe("PASS");
  });

  it("verdict is monotonic in the limit: anything passing at L passes at L' > L", () => {
    fc.assert(
      fc.property(fc.double({ min: 200, max: 270, noNaN: true }), fc.double({ min: 2, max: 30, noNaN: true }), fc.double({ min: 0.01, max: 20, noNaN: true }), (mm, limit, extra) => {
        const a = C2.run(swap(mm), plantWithLimit(limit), cfg).status;
        const b = C2.run(swap(mm), plantWithLimit(limit + extra), cfg).status;
        const sev = { PASS: 0, NEEDS_MOC: 1, NEEDS_DATA: 2, BLOCK: 3 } as const;
        return sev[b] <= sev[a];
      }),
    );
  });

  it("refuses an impeller larger than the casing accepts", () => {
    expect(() => C2.run(swap(280), plantWithLimit(10), cfg)).toThrow(EngineInputError);
  });

  it("missing design data gives NEEDS_DATA, not a guess", () => {
    const plant = plantWithLimit(10);
    delete plant[0]!.design["densityMax"];
    const r = C2.run(swap(260), plant, cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.arithmetic.join(" ")).toContain("densityMax");
  });

  it("a downstream item with no design pressure never lets C2 pass", () => {
    fc.assert(
      fc.property(fc.double({ min: 200, max: 270, noNaN: true }), fc.double({ min: 2, max: 60, noNaN: true }), fc.boolean(), (mm, limit, inModel) => {
        const plant = plantWithLimit(limit);
        plant[0]!.downstream = ["E-1", "E-2"];
        if (inModel) plant.push({ tag: "E-2", kind: "exchanger", design: {} });
        const r = C2.run(swap(mm), plant, cfg);
        const known = C2.run(swap(mm), plantWithLimit(limit), cfg);
        // a known limit exceeded still blocks; anything else becomes NEEDS_DATA
        return known.status === "BLOCK" ? r.status === "BLOCK" : r.status === "NEEDS_DATA";
      }),
    );
  });

  it("E1: with no known downstream limit, p_max is still returned with its arithmetic", () => {
    const plant = plantWithLimit(10);
    delete plant[1]!.design["designPressure"];
    const r = C2.run(swap(260), plant, cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.estimate).toBe(true); // affinity-law H0
    expect(r.outputs["shutoffDischargePressure"]!.value).toBeCloseTo(10.796848, 6);
    expect(r.arithmetic.join(" ")).toContain("E-1: no design pressure on record");

    const alone = plantWithLimit(10);
    alone[0]!.downstream = [];
    const r2 = C2.run(swap(260), alone, cfg);
    expect(r2.status).toBe("NEEDS_DATA");
    expect(r2.outputs["shutoffDischargePressure"]).toBeDefined();
  });

  it("E2: an ESTIMATE input other than H0 makes the result an estimate", () => {
    // Same impeller, vendor head: p_max = 9.4216 barg against 10.0 barg, inside the 10% band.
    const firm = C2.run(swap(240), plantWithLimit(10), cfg);
    expect(firm.status).toBe("PASS");
    expect(firm.estimate).toBe(false);

    const rho = plantWithLimit(10);
    rho[0]!.design["densityMax"] = { value: 850, unit: "kg/m3", source: "ESTIMATE" };
    const r = C2.run(swap(240), rho, cfg);
    expect(r.estimate).toBe(true);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.notes.join(" ")).toContain("densityMax");

    const lim = plantWithLimit(10);
    lim[1]!.design["designPressure"] = { value: 10, unit: "barg", source: "ESTIMATE" };
    expect(C2.run(swap(240), lim, cfg).estimate).toBe(true);
  });

  it("E2: an ESTIMATE value the verdict does not use leaves the result firm", () => {
    // Vendor head supplied for the new impeller, so the reference head is not used.
    const plant = plantWithLimit(16);
    plant[0]!.design["shutoffHead"] = { value: 95, unit: "m", source: "ESTIMATE" };
    const r = C2.run(swap(260, { shutoffHead: { value: 111, unit: "m", source: "VENDOR" } }), plant, cfg);
    expect(r.estimate).toBe(false);
    expect(r.status).toBe("PASS");
  });

  it("E3: when p_max cannot be computed, nothing is estimated and there are no outputs", () => {
    const plant = plantWithLimit(10);
    delete plant[0]!.design["densityMax"];
    const r = C2.run(swap(260), plant, cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.estimate).toBe(false);
    expect(r.outputs).toEqual({});
  });

  it("the default g is the basis value, so the default config gives the basis number", () => {
    const v = evaluate(swap(260), plantWithLimit(10));
    const c2 = v.results.find((r) => r.checkId === "C2")!;
    expect(c2.outputs["shutoffDischargePressure"]!.value).toBeCloseTo(10.796848, 6);
  });

  it("a worst-case density set by the change is used, and a density-only change is checked", () => {
    const r = C2.run(swap(240, { densityMax: { value: 1100, unit: "kg/m3", source: "USER" } }), plantWithLimit(10), cfg);
    expect(r.outputs["shutoffDischargePressure"]!.value).toBeCloseTo(11.751450, 6);
    expect(r.status).toBe("BLOCK");

    const onlyDensity: Change = { ...swap(240), newSpec: { densityMax: { value: 1100, unit: "kg/m3", source: "USER" } } };
    expect(C2.appliesTo(onlyDensity, plantWithLimit(10))).toBe(true);
    expect(C2.run(onlyDensity, plantWithLimit(10), cfg).status).toBe("BLOCK");
  });

  it("a malformed new value is rejected, never replaced by the old one", () => {
    const bad: unknown[] = [
      { value: "260", unit: "mm" },
      260,
      "260 mm",
      { value: 260 },
      null,
      { value: Number.NaN, unit: "mm" },
      { value: 260, unit: "MM" },
      { value: 260, unit: "bar" },
    ];
    for (const b of bad) {
      expect(() => C2.run({ ...swap(240), newSpec: { impellerDiameter: b } }, plantWithLimit(16), cfg), JSON.stringify(b)).toThrow(EngineInputError);
    }
  });

  it("a new speed with no reference speed needs data unless a vendor head is given", () => {
    const fast: Change = { ...swap(240), newSpec: { speed: { value: 3550, unit: "rpm", source: "USER" } } };
    const r = C2.run(fast, plantWithLimit(16), cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.arithmetic.join(" ")).toContain("P-1.speed");

    const withVendor: Change = { ...fast, newSpec: { ...fast.newSpec, shutoffHead: { value: 138, unit: "m", source: "VENDOR" } } };
    expect(C2.run(withVendor, plantWithLimit(16), cfg).status).toBe("PASS");
  });

  it("an estimate band outside (0, 1) is rejected instead of switching the band off", () => {
    for (const band of [Number.NaN, 0, -0.1, 1, 1.5, undefined as unknown as number]) {
      expect(() => C2.run(swap(260), plantWithLimit(11.5), { ...cfg, estimateBand: band }), String(band)).toThrow(EngineInputError);
    }
  });

  it("an unknown asset tag is never a PASS", () => {
    for (const tag of ["P-1O", " P-1", "p-1", ""]) {
      const v = evaluate({ ...swap(240), assetTag: tag }, plantWithLimit(16), cfg);
      expect(v.status, JSON.stringify(tag)).toBe("NEEDS_DATA");
      expect(v.results.map((r) => r.checkId)).toEqual(["INPUT"]);
    }
    const near = evaluate({ ...swap(240), assetTag: " p-1" }, plantWithLimit(16), cfg);
    expect(near.results[0]!.notes.join(" ")).toContain("Did you mean P-1");
  });

  it("evaluate() aggregates the worst status", () => {
    const v = evaluate(swap(260), plantWithLimit(10), cfg, undefined, new Date("2026-12-01T00:00:00Z"));
    expect(v.status).toBe("BLOCK");
    expect(v.results.map((r) => r.checkId)).toEqual(["C1", "C2", "C5"]);
    expect(v.computedAt).toBe("2026-12-01T00:00:00.000Z");
  });
});

describe("C2 vendor shutoff head cross-check", () => {
  const vendor = (mm: number, h: number) => swap(mm, { shutoffHead: { value: h, unit: "m", source: "VENDOR" } });

  it("a vendor head far below the affinity estimate cannot pass (8 m on a 245 mm impeller)", () => {
    const r = C2.run(vendor(245, 8), plantWithLimit(10), cfg);
    expect(r.status).toBe("NEEDS_DATA");
    expect(r.arithmetic.join(" ")).toContain("differs by 92% > 25%");
    expect(r.notes.join(" ")).toContain("Confirm the vendor curve value for 245 mm");
    // p_max is still reported from the vendor value.
    expect(r.outputs["shutoffDischargePressure"]!.value).toBeCloseTo(2.167080, 5);
  });

  it("a vendor head close to the estimate gives a firm verdict", () => {
    const r = C2.run(vendor(245, 98), plantWithLimit(10), cfg);
    expect(r.status).toBe("PASS");
    expect(r.estimate).toBe(false);
    expect(r.arithmetic.join(" ")).toContain("within 25% → consistent");
  });

  it("a vendor head far above the estimate that exceeds a limit still blocks", () => {
    expect(C2.run(vendor(245, 200), plantWithLimit(10), cfg).status).toBe("BLOCK");
  });

  it("outside the tolerance it is never PASS; inside it, a wide margin passes", () => {
    const hAff = (mm: number) => 95 * (mm / 240) ** 2;
    const far = fc.oneof(fc.double({ min: 0.01, max: 0.74, noNaN: true }), fc.double({ min: 1.26, max: 5, noNaN: true }));
    const near = fc.double({ min: 0.76, max: 1.24, noNaN: true });
    const mm = fc.double({ min: 150, max: 270, noNaN: true });
    fc.assert(fc.property(mm, far, (d, k) => C2.run(vendor(d, hAff(d) * k), plantWithLimit(1000), cfg).status !== "PASS"));
    fc.assert(fc.property(mm, near, (d, k) => C2.run(vendor(d, hAff(d) * k), plantWithLimit(1000), cfg).status === "PASS"));
  });
});

describe("C2 refuses a suction pressure below absolute zero", () => {
  it("instead of letting it lower p_max into a pass", () => {
    const vacuum = { suctionPressureMax: { value: -5, unit: "barg", source: "USER" } };
    expect(() => C2.run(swap(260, vacuum), plantWithLimit(10), cfg)).toThrow(EngineInputError);
    expect(() => C2.run(swap(260, { suctionPressureMax: { value: -100, unit: "kPag", source: "USER" } }), plantWithLimit(10), cfg)).not.toThrow();
    expect(() => C2.run(swap(260, { suctionPressureMax: { value: -110, unit: "kPag", source: "USER" } }), plantWithLimit(10), cfg)).toThrow(/below absolute zero/);
  });
});
