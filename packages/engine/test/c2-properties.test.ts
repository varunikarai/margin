import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Change,
  type Equipment,
  C2,
  DEFAULT_CONFIG,
  EngineInputError,
  SHUTOFF_HEAD_TOLERANCE,
  estimateShutoffHead,
  evaluate,
  exceedProbability,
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

  // With no speed on record the cross-check of a vendor head is skipped, and it was the only
  // place a diameter or speed of zero or less was refused: 0 rpm passed on the vendor head.
  it("refuses a diameter or speed of zero or less, new or on record, whichever way H0 is found", () => {
    const noSpeed = plantWithLimit(20);
    const at = (field: string, value: number, unit: string) => {
      const plant = plantWithLimit(20);
      plant[0]!.design[field] = { value, unit, source: "VENDOR" };
      return plant;
    };
    const vendor = { shutoffHead: { value: 96, unit: "m", source: "VENDOR" } };
    const rpm = (value: number) => ({ speed: { value, unit: "rpm", source: "USER" } });
    expect(C2.run(swap(245, { ...vendor, ...rpm(2950) }), noSpeed, cfg).status).toBe("PASS");
    for (const bad of [0, -2950]) expect(() => C2.run(swap(245, { ...vendor, ...rpm(bad) }), noSpeed, cfg), `${bad} rpm`).toThrow("P-1: new speed must be positive");
    for (const bad of [0, -245]) expect(() => C2.run(swap(bad, { ...vendor, ...rpm(2950) }), noSpeed, cfg), `${bad} mm`).toThrow("P-1: new impellerDiameter must be positive");
    const suctionOnly = { ...swap(240), newSpec: { suctionPressureMax: { value: 1.6, unit: "barg", source: "USER" } } };
    expect(() => C2.run(suctionOnly, at("impellerDiameter", -240, "mm"), cfg)).toThrow("P-1: impellerDiameter on record must be positive");
    expect(() => C2.run(suctionOnly, at("speed", 0, "rpm"), cfg)).toThrow("P-1: speed on record must be positive");
  });

  it("refuses an impeller larger than the casing accepts", () => {
    expect(() => C2.run(swap(280), plantWithLimit(10), cfg)).toThrow(EngineInputError);
  });

  // 286 × 0.001 is 0.28600000000000003, so 286 mm in a 0.286 m casing was refused as too large.
  it("accepts an impeller exactly at the casing maximum, whatever unit either is written in", () => {
    const casing = (value: number, unit: string) => {
      const plant = plantWithLimit(60);
      plant[0]!.design["impellerDiameterMaxForCasing"] = { value, unit, source: "VENDOR" };
      return plant;
    };
    const refused: number[] = [];
    for (let mm = 200; mm <= 400; mm++) {
      try {
        C2.run(swap(mm), casing(mm / 1000, "m"), cfg);
      } catch {
        refused.push(mm);
      }
      expect(() => C2.run(swap(mm + 0.01), casing(mm / 1000, "m"), cfg), `${mm}.01 mm`).toThrow("exceeds casing maximum");
    }
    expect(refused).toEqual([]);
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
    const r = C2.run(vendor(245, 98), plantWithLimit(11), cfg);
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

describe("C2 firm pressure close to the limit (C2-1.4.0)", () => {
  const vendor = (mm: number, h0: number) => swap(mm, { shutoffHead: { value: h0, unit: "m", source: "VENDOR" } });
  const set = (newSpec: Change["newSpec"]): Change => ({ ...swap(240), newSpec });
  const m = (value: number, unit: string) => ({ value, unit, source: "USER" as const });

  it("goes to MOC review inside the band, and says what the review must confirm", () => {
    const r = C2.run(vendor(245, 98), plantWithLimit(10), cfg);
    expect(r).toMatchObject({ status: "NEEDS_MOC", estimate: false });
    expect(r.limitHit).toBeUndefined();
    expect(r.arithmetic).toContain("E-1 design pressure 10.0000 barg: 9.6717 barg is below the limit but within 10% → MOC REVIEW");
    expect(r.notes).toEqual([
      "This change leaves 9.6717 barg within 10% of the design pressure of E-1. The MOC review must confirm the shutoff head of 98.000 m, for example with the pump's shop test.",
    ]);
  });

  it("the edge counts as inside, just under it passes, and the site band moves it", () => {
    // Density 850, g 9.81: a head of (9 - 1.5) bar / (rho g) puts p_max at 9.00 of 10.00 barg.
    const edge = 7.5e5 / (850 * 9.81);
    expect(C2.run(vendor(240, edge * 1.000001), plantWithLimit(10), cfg).status).toBe("NEEDS_MOC");
    expect(C2.run(vendor(240, edge * 0.999999), plantWithLimit(10), cfg).status).toBe("PASS");
    expect(C2.run(vendor(245, 98), plantWithLimit(10), { ...cfg, estimateBand: 0.02 }).status).toBe("PASS");
    // Exactly on it: with no pump rise, p_max is the new suction, 9 of 10 barg to the last bit.
    const flat = plantWithLimit(10);
    flat[0]!.design["shutoffHead"] = { value: 0, unit: "m", source: "VENDOR" };
    expect(C2.run(set({ suctionPressureMax: m(9, "barg") }), flat, cfg).status).toBe("NEEDS_MOC");
    // The same pump with that suction already on record, its head of 0 m written again: nothing moved.
    flat[0]!.design["suctionPressureMax"] = { value: 9, unit: "barg", source: "DATASHEET" };
    expect(C2.run(set({ shutoffHead: m(0, "m") }), flat, cfg).status).toBe("PASS");
  });

  it("a pump left as it is on record passes, in whatever unit the values are written", () => {
    for (const spec of [
      { impellerDiameter: m(240, "mm") },
      { impellerDiameter: m(0.24, "m"), suctionPressureMax: m(150, "kPag"), densityMax: m(850, "kg/m3"), shutoffHead: m(95, "m") },
    ]) {
      const r = C2.run(set(spec), plantWithLimit(10), cfg);
      expect(r.status, JSON.stringify(spec)).toBe("PASS");
      expect(r.notes).toEqual([]);
    }
  });

  it("each pump value that moves off the record counts, up or down", () => {
    for (const spec of [
      { suctionPressureMax: m(1.6, "barg") },
      { suctionPressureMax: m(1.4, "barg") },
      { densityMax: m(860, "kg/m3") },
      { shutoffHead: m(96, "m") },
      { impellerDiameter: m(241, "mm"), shutoffHead: m(95, "m") },
    ]) {
      expect(C2.run(set(spec), plantWithLimit(10), cfg).status, JSON.stringify(spec)).toBe("NEEDS_MOC");
    }
    // A new speed with none on record is not the pump on record, even at the same head.
    expect(C2.run(set({ speed: m(2950, "rpm"), shutoffHead: m(95, "m") }), plantWithLimit(10), cfg).status).toBe("NEEDS_MOC");
  });

  it("never softens the stricter answers: an estimate, an unconfirmed head or a missing limit stays NEEDS_DATA", () => {
    expect(C2.run(swap(245), plantWithLimit(10), cfg).status).toBe("NEEDS_DATA");
    const doubtful = C2.run(vendor(270, 89.95), plantWithLimit(10), cfg); // 26% under the 120.2 m estimate, 9.0004 barg
    expect(doubtful.status).toBe("NEEDS_DATA");
    expect(doubtful.notes.join()).not.toContain("The MOC review must confirm");
    const plant = plantWithLimit(10);
    plant[0]!.downstream = ["E-1", "E-2"];
    expect(C2.run(vendor(245, 98), plant, cfg).status).toBe("NEEDS_DATA");
  });

  it("a firm change that passes has P(exceed) = 0 when suction is not a vacuum, unless the pump is unchanged", () => {
    fc.assert(
      fc.property(fc.double({ min: 75, max: 115, noNaN: true }), fc.double({ min: 5, max: 20, noNaN: true }), (h0, limit) => {
        const r = C2.run(vendor(245, h0), plantWithLimit(limit), cfg);
        return r.status !== "PASS" || r.outputs["exceedProbability"]!.value === 0;
      }),
    );
  });
});

describe("C2 P(exceed), display only (C2-1.2.0)", () => {
  const pOf = (r: ReturnType<typeof C2.run>) => r.outputs["exceedProbability"]?.value;

  it("the P-101 baseline and the headline swap, by hand", () => {
    // 240 mm: p_max 9.421575 barg, rise 7.921575 bar. e* = 0.578425 / 7.921575; P = (0.1 - e*) / 0.2 = 13.5%.
    const base = C2.run(swap(240), plantWithLimit(10), cfg);
    expect(base.status).toBe("PASS");
    expect(pOf(base)).toBeCloseTo((0.1 - 0.578425 / 7.921575) / 0.2, 6);
    // 260 mm: p_max 10.796848 barg, rise 9.296848 bar. e* = -0.796848 / 9.296848; P = 92.9%.
    const swapped = C2.run(swap(260), plantWithLimit(10), cfg);
    expect(swapped.status).toBe("BLOCK");
    expect(pOf(swapped)).toBeCloseTo((0.1 + 0.796848 / 9.296848) / 0.2, 6);
    expect(swapped.outputs["exceedProbability"]!.unit).toBe("1");
    expect(swapped.arithmetic.join("\n")).toContain("P(exceed E-1 design pressure) = 92.9% if the true H0 is anywhere within ±10%");
    // The source printed is the one that was read, not the standard it cites.
    expect(swapped.arithmetic.join("\n")).toContain("5 to 10% in Webber et al., 2018");
    expect(swapped.arithmetic.join("\n")).not.toContain("API 610");
    expect(swapped.arithmetic.join("\n")).toContain("[display only, verdict unchanged]");
  });

  it("is one half at the limit, and 0 or 1 beyond the tolerance", () => {
    fc.assert(
      fc.property(fc.double({ min: 1e5, max: 1e8, noNaN: true }), fc.double({ min: 1e3, max: 1e7, noNaN: true }), (p, rise) => {
        const at = (limitPa: number) => exceedProbability(q(p, "Pa"), q(rise, "Pa"), q(limitPa, "Pa"));
        const t = SHUTOFF_HEAD_TOLERANCE;
        return Math.abs(at(p) - 0.5) < 1e-12 && at(p + 1.001 * t * rise) === 0 && at(p - 1.001 * t * rise) === 1;
      }),
    );
  });

  it("never rises with the limit and stays within 0..1", () => {
    fc.assert(
      fc.property(fc.double({ min: 200, max: 270, noNaN: true }), fc.double({ min: 2, max: 60, noNaN: true }), fc.double({ min: 1, max: 3, noNaN: true }), (mm, lo, k) => {
        const a = pOf(C2.run(swap(mm), plantWithLimit(lo), cfg))!;
        const b = pOf(C2.run(swap(mm), plantWithLimit(lo * k), cfg))!;
        return b >= 0 && b <= a && a <= 1;
      }),
    );
  });

  it("an estimate that passes has P(exceed) = 0 when suction is not a vacuum: why a 10% band covers a 10% head tolerance", () => {
    fc.assert(
      fc.property(fc.double({ min: 200, max: 270, noNaN: true }), fc.double({ min: 2, max: 60, noNaN: true }), (mm, limit) => {
        fc.pre(mm !== 240);
        const r = C2.run(swap(mm), plantWithLimit(limit), cfg);
        return r.status !== "PASS" || pOf(r) === 0;
      }),
    );
    // The edge: gauge p_max at 89.99% of the gauge limit still passes, with P = 0.
    const edge = C2.run(swap(260), plantWithLimit(10.796848 / 0.8999), cfg);
    expect(edge.status).toBe("PASS");
    expect(pOf(edge)).toBe(0);
  });

  it("uses the tightest of several downstream limits", () => {
    const plant = plantWithLimit(16);
    plant[0]!.downstream = ["E-1", "E-2"];
    plant.push({ tag: "E-2", kind: "exchanger", design: { designPressure: { value: 10, unit: "barg", source: "DATASHEET" } } });
    const r = C2.run(swap(240), plant, cfg);
    expect(pOf(r)).toBeCloseTo(pOf(C2.run(swap(240), plantWithLimit(10), cfg))!, 12);
    expect(r.arithmetic.join(" ")).toContain("P(exceed E-2 design pressure)");
  });

  it("is absent with no known limit, and the verdict is the same as before C2-1.2.0", () => {
    const plant = plantWithLimit(10);
    delete plant[1]!.design["designPressure"];
    expect(C2.run(swap(260), plant, cfg).outputs["exceedProbability"]).toBeUndefined();
    // Display only: the pump as it is on record has a real chance of exceeding (13.5%) and stays a PASS.
    const same = C2.run(swap(240), plantWithLimit(10), cfg);
    expect(same.status).toBe("PASS");
    expect(pOf(same)).toBeGreaterThan(0.13);
  });
});
