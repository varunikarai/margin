import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";
import { units } from "@margin/engine";
import { FIELD_KINDS, MAX_SUSPECTS, REGISTER_COLUMNS, diffRegister, droppedValues, liquidRangeSuspects, parseCsv, readRegister, unitSuspects, writeRegister } from "../backend/core/registerCsv.ts";

const HEADER = REGISTER_COLUMNS.join(",");
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");
const PSV = "PSV-1,psv,Relief valve,setPressure,10,barg,DATASHEET,PSV datasheet";

describe("register CSV round trip", () => {
  it("writes the 50-item demo plant and reads it back exactly, with the same plant hash", () => {
    const plant = loadPlant();
    const r = readRegister(writeRegister(plant));
    expect(r.errors).toEqual([]);
    expect(r.items).toEqual(plant);
    expect(hashOf(r.items)).toBe(hashOf(plant));
  });

  it("ships the demo plant as demo-plant/register.csv (regenerate with `npm run register:export`)", () => {
    const file = readFileSync(new URL("../../../demo-plant/register.csv", import.meta.url), "utf8");
    expect(file).toBe(writeRegister(loadPlant()));
  });
});

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, commas, CRLF and a spreadsheet BOM", () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\nd,,e\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["d", "", "e"],
    ]);
  });
});

describe("readRegister", () => {
  it("reads values, yes/no facts, lists and the relief basis in any row order", () => {
    const r = readRegister(
      csv(
        "E-1,exchanger,Cooler,reliefBasis.scenarios,fire; blocked outlet: P-1,,,",
        "E-1,exchanger,,designPressure,10,barg,DATASHEET,nameplate",
        "E-1,exchanger,,reliefBasis.psvTag,PSV-1,,,",
        "P-1,pump,Pump,shutoffHead,95,m,vendor,\"vendor curve, 240 mm\"",
        "P-1,pump,,downstream,E-1,,,",
        "L-1,line,,canBeBlockedIn,true,,,",
        PSV,
      ),
    );
    expect(r.errors).toEqual([]);
    const [e1, p1, l1] = r.items;
    expect(e1).toEqual({
      tag: "E-1",
      kind: "exchanger",
      name: "Cooler",
      design: { designPressure: { value: 10, unit: "barg", source: "DATASHEET", ref: "nameplate" } },
      reliefBasis: { psvTag: "PSV-1", scenariosCovered: ["fire", "blocked outlet: P-1"] },
    });
    expect(p1!.design["shutoffHead"]).toEqual({ value: 95, unit: "m", source: "VENDOR", ref: "vendor curve, 240 mm" });
    expect(p1!.downstream).toEqual(["E-1"]);
    expect(l1!.design["canBeBlockedIn"]).toBe(true);
  });

  const bad: [string, string, RegExp][] = [
    ["a wrong header", "tag,kind,value\nP-1,pump,1", /first line must be exactly/],
    ["an unknown kind", csv("P-1,compressor,,,,,,"), /kind "compressor"/],
    ["a number with no unit", csv("P-1,pump,,speed,2950,,,"), /needs a unit/],
    ["a unit the engine does not know", csv("P-1,pump,,impellerDiameter,24,cm,,"), /impellerDiameter/],
    ["text where a number goes", csv("P-1,pump,,speed,fast,rpm,,"), /not a number/],
    ["a hexadecimal number", csv("P-1,pump,,speed,0x10,rpm,,"), /not a number/],
    ["the same field twice", csv("P-1,pump,,speed,2950,rpm,,", "P-1,pump,,speed,1475,rpm,,"), /given twice/],
    ["a contradicting kind", csv("P-1,pump,,speed,2950,rpm,,", "P-1,vessel,,designPressure,5,barg,,"), /contradicts/],
    ["an unknown source", csv("P-1,pump,,speed,2950,rpm,GUESS,"), /source "GUESS"/],
    ["a relief valve that is not in the register", csv("E-1,exchanger,,reliefBasis.psvTag,PSV-9,,,"), /PSV-9 is not in the register/],
    ["a relief valve that is not a relief valve", csv("E-1,exchanger,,reliefBasis.psvTag,P-1,,,", "P-1,pump,,,,,,"), /not a relief valve/],
    ["scenarios with no relief valve", csv("E-1,exchanger,,reliefBasis.scenarios,fire,,,"), /no reliefBasis.psvTag/],
    ["a downstream item that is not in the register", csv("P-1,pump,,downstream,E-9,,,"), /downstream E-9/],
    ["a pump that lists itself downstream", csv("P-1,pump,,downstream,P-1,,,"), /P-1: lists itself as downstream/],
    [
      "a highest temperature below the closed-in one (C6 would read no warming)",
      csv("L-1,line,,blockedInTemperature,77,degC,DATASHEET,", "L-1,line,,maxTemperature,30,degC,DATASHEET,"),
      /L-1: maxTemperature 30 degC is below blockedInTemperature 77 degC; the highest temperature includes the one it is closed in at, so one of them is wrong \(if 77 is in °F, it is about 25 degC\)/,
    ],
    [
      "a pump's field on an item of another kind (C2 runs only from a pump, so it would never be checked)",
      csv("P-1,vessel,,impellerDiameter,240,mm,VENDOR,"),
      /P-1: impellerDiameter belongs on a pump, but P-1 is a vessel; C2 reads it only on a pump, so correct the kind or move the value/,
    ],
    ["a C6 field on a vessel (C6 reads it only on a line or an exchanger)", csv("V-1,vessel,,canBeBlockedIn,true,,,"), /V-1: canBeBlockedIn belongs on a line or an exchanger, but V-1 is a vessel; C6/],
    [
      "two tags that differ only in letter case (one item's values split, and \"given twice\" never fires)",
      csv("e-1,vessel,,designPressure,5,barg,DATASHEET,", "E-1,vessel,,designPressure,50,barg,DATASHEET,"),
      /tag "E-1" differs from "e-1" on line 2 only in letter case/,
    ],
    ["a short row", csv("P-1,pump,,speed"), /expected 8 columns/],
    ["a value with no field name (it was dropped, and C3 then took V-1's alarm as absent)", csv("V-1,vessel,,,11,barg,DATASHEET,alarm list"), /V-1: the value 11 barg has no field name/],
    ["a unit with no field name", csv("V-1,vessel,,,,barg,,"), /V-1: the unit barg has no field name/],
    ["no equipment", csv(""), /no equipment/],
    ["a design pressure in a length unit", csv("E-1,exchanger,,designPressure,10,m,,"), /E-1\.designPressure: "m" is not a pressure unit/],
    ["a shutoff head in a pressure unit", csv("P-1,pump,,shutoffHead,9,barg,VENDOR,"), /"barg" is not a length unit/],
    ["a density in a pressure unit", csv("P-1,pump,,densityMax,1000,bar,,"), /not a density unit/],
    ["a relief capacity in a length unit", csv("PSV-1,psv,,ratedCapacity,40,m,,"), /not a volume flow unit/],
    ["a yes/no where a check reads a number", csv("E-1,exchanger,,designPressure,TRUE,,,"), /must be a pressure with a unit/],
    ["a number where a check reads a yes/no", csv("L-1,line,,canBeBlockedIn,1,,,"), /must be true or false/],
    ["a yes/no with a unit", csv("L-1,line,,canBeBlockedIn,true,m,,"), /a yes\/no takes no unit/],
    ["a number with no source (it would read as a firm datasheet value)", csv("E-1,exchanger,,designPressure,10,barg,,"), /E-1\.designPressure: a number needs a source/],
    ["a name longer than the register keeps", csv(`E-1,exchanger,${"x".repeat(256)},designPressure,10,barg,DATASHEET,`), /name is longer than 255 characters/],
    ["a negative pump flow (C5 would read it as within any relief valve)", csv("P-1,pump,,flowAtRelievingPressure,-250,m3/h,VENDOR,"), /P-1\.flowAtRelievingPressure: -250 m3\/h cannot be negative/],
    ["a negative relief capacity", csv("PSV-1,psv,,ratedCapacity,-40,m3/h,DATASHEET,"), /cannot be negative/],
    ["a negative density", csv("P-1,pump,,densityMax,-850,kg/m3,DATASHEET,"), /cannot be negative/],
    ["a negative impeller diameter", csv("P-1,pump,,impellerDiameter,-240,mm,VENDOR,"), /cannot be negative/],
    ["a negative bulk modulus", csv("L-1,line,,bulkModulus,-1100,MPa,DATASHEET,"), /cannot be negative/],
    ["a shutoff head of 0 (an export's blank: P-101's 260 mm change then read 1.50 barg and was allowed)", csv("P-1,pump,,shutoffHead,0,m,VENDOR,"), /P-1\.shutoffHead: 0 m must be more than zero; if the value is not known, leave the row out/],
    ["a density of 0", csv("P-1,pump,,densityMax,0,kg/m3,DATASHEET,"), /must be more than zero/],
    ["a speed of 0", csv("P-1,pump,,speed,0,rpm,DATASHEET,"), /must be more than zero/],
    ["an impeller diameter of 0", csv("P-1,pump,,impellerDiameter,0,mm,DATASHEET,"), /must be more than zero/],
    ["a casing maximum of 0", csv("P-1,pump,,impellerDiameterMaxForCasing,0,mm,DATASHEET,"), /must be more than zero/],
    ["a compressibility of 0", csv("L-1,line,,compressibility,0,1/Pa,DATASHEET,"), /must be more than zero/],
    ["a bulk modulus of 0", csv("L-1,line,,bulkModulus,0,MPa,DATASHEET,"), /must be more than zero/],
    ["a pressure below absolute zero", csv("P-1,pump,,suctionPressureMax,-1.5,barg,DATASHEET,"), /-1\.5 barg is below absolute zero pressure/],
    ["a temperature at absolute zero", csv("L-1,line,,maxTemperature,-273.15,degC,USER,"), /is at or below absolute zero/],
    ["a temperature below absolute zero", csv("L-1,line,,maxTemperature,-300,degC,USER,"), /is at or below absolute zero/],
    ["a check's field in the wrong case (C3 would take the alarm as absent)", csv("V-1,vessel,,alarmhigh,12.5,barg,DATASHEET,"), /V-1: field "alarmhigh" looks like "alarmHigh"; write it exactly/],
    ["a check's field one letter off", csv("V-1,vessel,,tripHighHig,12,barg,DATASHEET,"), /looks like "tripHighHigh"/],
    ["a check's field with a letter swapped", csv("P-1,pump,,densityMux,850,kg/m3,DATASHEET,"), /looks like "densityMax"/],
    ["a suction pressure in bar, gauge or absolute unsaid (read as absolute, 1.01 bar low if meant gauge)", csv("P-1,pump,,suctionPressureMax,1.5,bar,DATASHEET,"), /P-1\.suctionPressureMax: "bar" does not say gauge or absolute; write barg or bara/],
    ["a design pressure in psi, gauge or absolute unsaid", csv("E-1,exchanger,,designPressure,145,psi,DATASHEET,"), /write psig or psia/],
    ["a temperature in °C as a plant export writes it (names the units to use)", csv("L-1,line,,maxTemperature,30,°C,USER,"), /L-1\.maxTemperature: Unknown unit "°C" \(use K, degC, degF\)/],
    ["a unit named like a JavaScript built-in (once crashed the import)", csv("P-1,pump,,speed,2950,toString,DATASHEET,"), /P-1\.speed: Unknown unit "toString"/],
    ["a gauge pressure written bar(g)", csv("P-1,pump,,suctionPressureMax,1.5,bar(g),DATASHEET,"), /Unknown unit "bar\(g\)" \(use Pa, kPa, MPa, bara, psia, barg, kPag, psig\)/],
  ];
  for (const [what, text, msg] of bad) {
    it(`refuses ${what}, imports nothing, and says which line`, () => {
      const r = readRegister(text);
      expect(r.items).toEqual([]);
      expect(r.errors.length).toBeGreaterThan(0);
      expect(r.errors.map((e) => e.message).join("\n")).toMatch(msg);
      expect(r.errors[0]!.line).toBeGreaterThanOrEqual(1);
    });
  }

  it("reads a spreadsheet's TRUE / FALSE as a yes/no fact", () => {
    const r = readRegister(csv("L-1,line,,canBeBlockedIn,TRUE,,,", "L-2,line,,canBeBlockedIn,False,,,"));
    expect(r.errors).toEqual([]);
    expect(r.items.map((e) => e.design["canBeBlockedIn"])).toEqual([true, false]);
  });

  it("accepts any unit of the right kind for a field a check reads", () => {
    const r = readRegister(csv("E-1,exchanger,,designPressure,150,psig,DATASHEET,", "P-1,pump,,shutoffHead,310,ft,VENDOR,"));
    expect(r.errors).toEqual([]);
  });

  it("accepts a pressure that says absolute, and bar for a property that is not a pressure level", () => {
    const r = readRegister(
      csv("P-1,pump,,suctionPressureMax,2.5,bara,DATASHEET,", "E-1,exchanger,,designPressure,1.1,MPa,DATASHEET,", "L-1,line,,bulkModulus,11000,bar,DATASHEET,"),
    );
    expect(r.errors).toEqual([]);
  });

  it("keeps a field no check reads, when it is not a near miss of one that a check does", () => {
    const r = readRegister(csv("PT-1,transmitter,,rangeMax,16,barg,DATASHEET,", "PT-1,transmitter,,rangeMin,0,barg,DATASHEET,", "P-1,pump,,sealPlan,53,1,USER,"));
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.items.find((e) => e.tag === "PT-1")!.design)).toEqual(["rangeMax", "rangeMin"]);
  });

  it("still accepts values a field can really take: vacuum, below 0 °C, no flow, water below 4 °C", () => {
    const r = readRegister(
      csv(
        "P-1,pump,,suctionPressureMax,-0.9,barg,DATASHEET,",
        "P-1,pump,,flowAtRelievingPressure,0,m3/h,VENDOR,shutoff below relieving pressure",
        "L-1,line,,maxTemperature,-40,degC,USER,",
        "L-1,line,,thermalExpansionCoeff,-6.8e-5,1/K,ESTIMATE,water at 1 °C (C6 explains it does not model this)",
      ),
    );
    expect(r.errors).toEqual([]);
  });

  it("puts every design field of the demo plant in the kind of unit its check expects", () => {
    for (const e of loadPlant()) {
      for (const [field, v] of Object.entries(e.design)) {
        const want = FIELD_KINDS[field];
        if (want === undefined) continue;
        if (want === "yes/no") expect(typeof v, `${e.tag}.${field}`).toBe("boolean");
        else expect(units.sameDim(units.q(v.value, v.unit).dim, want.dim), `${e.tag}.${field}`).toBe(true);
      }
    }
  });

  // An unclosed quote reads every later row as text of that one cell. V-201's alarm and trip rows went
  // into the reference of its design pressure, the import said nothing, and C3 took both as absent.
  describe("a broken quote", () => {
    const psv = "PSV-1,psv,,setPressure,14,barg,DATASHEET,";
    const vessel = (ref: string, last = "alarm list") =>
      csv(psv, "V-1,vessel,,reliefBasis.psvTag,PSV-1,,,", `V-1,vessel,,designPressure,14,barg,DATASHEET,${ref}`, `V-1,vessel,,alarmHigh,11,barg,DATASHEET,${last}`);

    it("refuses one that never closes, with the line it opens on", () => {
      expect(readRegister(vessel("nameplate")).items.find((e) => e.tag === "V-1")!.design["alarmHigh"]).toMatchObject({ value: 11 });
      const r = readRegister(vessel('"nameplate'));
      expect(r.items).toEqual([]);
      expect(r.errors).toEqual([{ line: 4, message: expect.stringContaining("never closed") }]);
    });

    it("refuses one that a later quoted cell closes by accident", () => {
      const r = readRegister(vessel('"nameplate', '"alarm list, rev 3"'));
      expect(r.items).toEqual([]);
      expect(r.errors).toEqual([{ line: 4, message: expect.stringContaining("text after its closing quote") }]);
    });

    it("still reads spaces after a closing quote, and a quote mark inside an unquoted cell", () => {
      const r = readRegister(csv('P-1,pump,"Pump, feed" ,speed,2950,rpm,VENDOR,4" flange'));
      expect(r.errors).toEqual([]);
      expect(r.items[0]).toMatchObject({ name: "Pump, feed", design: { speed: { ref: '4" flange' } } });
    });
  });

  it("reports the line of the bad row", () => {
    const r = readRegister(csv(PSV, "P-1,pump,,speed,fast,rpm,,"));
    expect(r.errors).toEqual([{ line: 3, message: 'P-1.speed: "fast" is not a number' }]);
  });

  it("refuses the demo register with P-101's kind written as vessel, which would take C2 off its impeller change", () => {
    const text = readFileSync(new URL("../../../demo-plant/register.csv", import.meta.url), "utf8");
    const swapped = text.replace(/^P-101,pump,/gm, "P-101,vessel,");
    const r = readRegister(swapped);
    expect(r.items).toEqual([]);
    expect(r.errors.map((e) => e.message)).toContain(
      "P-101: shutoffHead belongs on a pump, but P-101 is a vessel; C2 reads it only on a pump, so correct the kind or move the value",
    );
    // What it would have let through: with P-101 as a vessel, 260 mm passes on C1 alone.
    const asVessel = loadPlant().map((e) => (e.tag === "P-101" ? { ...e, kind: "vessel" as const } : e));
    const raw = { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm" } } };
    expect(checkRaw("X", raw, asVessel).allowed).toBe(true);
    expect(checkRaw("X", raw, loadPlant()).status).toBe("BLOCK");
  });

  it("never lets a zeroed shutoff head turn P-101's BLOCK into an allowed change", () => {
    const change = DEMO_CHANGES.find((d) => d.slot === "change-1")!.change;
    const zeroed = loadPlant().map((e) => (e.tag === "P-101" ? { ...e, design: { ...e.design, shutoffHead: { ...e.design["shutoffHead"]!, value: 0 } } } : e));
    expect(checkRaw("MOC-1", change, loadPlant()).allowed).toBe(false);
    expect(checkRaw("MOC-1", change, zeroed).allowed).toBe(true);
    expect(readRegister(writeRegister(zeroed)).items).toEqual([]);
  });

  it("says why a spreadsheet's CSV is refused: semicolons between columns, a decimal comma, headings as field names", () => {
    const semi = readRegister("tag;kind;name;field;value;unit;source;ref\nE-1;vessel;;designPressure;10;barg;DATASHEET;\n");
    expect(semi.errors[0]!.message).toContain("this file separates columns with semicolons, so save it as comma-separated CSV");
    const tabs = readRegister("tag\tkind\tname\tfield\tvalue\tunit\tsource\tref\n");
    expect(tabs.errors[0]!.message).toContain("separates columns with tabs");
    // A header that is wrong for another reason gets no separator hint.
    expect(readRegister("tag;kind;value\n").errors[0]!.message).toBe(`the first line must be exactly: ${REGISTER_COLUMNS.join(",")}`);
    const comma = readRegister(csv(PSV, 'E-1,vessel,,designPressure,"9,5",barg,DATASHEET,'));
    expect(comma.items).toEqual([]);
    expect(comma.errors[0]!.message).toBe('E-1.designPressure: "9,5" is not a number; write it with a decimal point and no thousands separator (9.5)');
    // Three digits after the comma could be a thousands separator: both readings are offered.
    expect(readRegister(csv(PSV, 'E-1,vessel,,designPressure,"1,000",kPag,DATASHEET,')).errors[0]!.message).toContain("(1.000 or 1000)");
    // Spreadsheet headings turned into field names: design_pressure, "alarm high", Trip-High-High.
    for (const [given, meant] of [["design_pressure", "designPressure"], ["alarm high", "alarmHigh"], ["Trip-High-High", "tripHighHigh"], ["set_presure", "setPressure"]]) {
      expect(readRegister(csv(PSV, `E-1,vessel,,${given},9,barg,DATASHEET,`)).errors[0]!.message).toBe(
        `E-1: field "${given}" looks like "${meant}"; write it exactly, or the checks never read it`,
      );
    }
    expect(readRegister(csv(PSV, "E-1,vessel,,no such field,9,barg,DATASHEET,")).errors[0]!.message).toBe('E-1: field "no such field" is not a valid field name');
    // The panel shows canBeBlockedIn as yes or no; the register takes true or false and says so.
    expect(readRegister(csv(PSV, "L-1,line,,canBeBlockedIn,Yes,,,")).errors[0]!.message).toBe('L-1.canBeBlockedIn: must be true or false, not "Yes"; write true');
    expect(readRegister(csv(PSV, "L-1,line,,canBeBlockedIn,no,,,")).errors[0]!.message).toBe('L-1.canBeBlockedIn: must be true or false, not "no"; write false');
    expect(readRegister(csv(PSV, "L-1,line,,canBeBlockedIn,maybe,,,")).errors[0]!.message).toBe('L-1.canBeBlockedIn: must be true or false, not "maybe"');
  });
});

describe("diffRegister", () => {
  it("says what an import would add, remove and change, ignoring key order", () => {
    const plant = loadPlant();
    const next = readRegister(writeRegister(plant)).items.filter((e) => e.tag !== "P-102");
    next.push({ tag: "PT-999", kind: "transmitter", design: {} });
    const e101 = next.find((e) => e.tag === "E-101")!;
    e101.design = { ...e101.design, designPressure: { value: 12, unit: "barg", source: "DATASHEET" } };
    const d = diffRegister(plant, next);
    expect(d.added).toEqual(["PT-999"]);
    expect(d.removed).toEqual(["P-102"]);
    expect(d.changed).toEqual(["E-101"]);
    expect(d.unchanged).toBe(plant.length - 2);
  });
});

describe("unitSuspects: values an import would move ten times or more", () => {
  const plant = () => loadPlant();
  const edit = (tag: string, field: string, value: number, unit: string) =>
    plant().map((e) => (e.tag === tag ? { ...e, design: { ...e.design, [field]: { ...e.design[field]!, value, unit } } } : e));

  it("names a specific gravity entered as kg/m3 and a design pressure entered in psi", () => {
    expect(unitSuspects(plant(), edit("P-101", "densityMax", 0.85, "kg/m3"))).toEqual([
      "P-101.densityMax: 850 kg/m3 → 0.85 kg/m3, about 1000 times smaller",
    ]);
    expect(unitSuspects(plant(), edit("E-101", "designPressure", 145, "barg"))[0]).toMatch(
      /^E-101\.designPressure: 10 barg → 145 barg, about 13 times larger$/,
    );
  });

  it("compares gauge with gauge where absolute terms hide the slip: MPa as barg on suction, psi as barg on a low design pressure", () => {
    // 1.5 → 0.15 barg is 2.5 → 1.16 bara, only about 2 times in absolute terms.
    expect(unitSuspects(plant(), edit("P-101", "suctionPressureMax", 0.15, "barg"))).toEqual([
      "P-101.suctionPressureMax: 1.5 barg → 0.15 barg, about 10 times smaller as gauge pressure",
    ]);
    expect(unitSuspects(plant(), edit("L-101", "blockedInPressure", 0.3, "barg"))).toEqual([
      "L-101.blockedInPressure: 3 barg → 0.3 barg, about 10 times smaller as gauge pressure",
    ]);
    // 1.5 barg typed in psi (21.8) is 2.5 → 22.8 bara, 9 times in absolute terms.
    const low = plant().map((e) => (e.tag === "E-101" ? { ...e, design: { ...e.design, designPressure: { ...e.design["designPressure"]!, value: 1.5 } } } : e));
    const psi = low.map((e) => (e.tag === "E-101" ? { ...e, design: { ...e.design, designPressure: { ...e.design["designPressure"]!, value: 21.8 } } } : e));
    expect(unitSuspects(low, psi)).toEqual(["E-101.designPressure: 1.5 barg → 21.8 barg, about 15 times larger as gauge pressure"]);
  });

  it("stays quiet on real changes, restated units and offset scales", () => {
    expect(unitSuspects(plant(), plant())).toEqual([]);
    expect(unitSuspects(plant(), edit("E-101", "designPressure", 16, "barg"))).toEqual([]);
    // 10 barg restated in psig is the same pressure.
    expect(unitSuspects(plant(), edit("E-101", "designPressure", 145.04, "psig"))).toEqual([]);
    // A lower design pressure is the safe way for these checks (C3 compares it), so near zero is not flagged.
    expect(unitSuspects(plant(), edit("E-101", "designPressure", 0.5, "barg"))).toEqual([]);
    // °C compared in kelvin: 30 → 300 °C is under two times.
    expect(unitSuspects(plant(), edit("L-101", "maxTemperature", 300, "degC"))).toEqual([]);
  });

  it("ignores added items, yes/no fields and values it cannot convert", () => {
    const next = [...plant(), { tag: "NEW-1", kind: "vessel" as const, design: {} }];
    expect(unitSuspects(plant(), next)).toEqual([]);
    const flipped = plant().map((e) => (e.tag === "L-101" ? { ...e, design: { ...e.design, canBeBlockedIn: true } } : e));
    expect(unitSuspects(plant(), flipped as never)).toEqual([]);
    expect(unitSuspects(plant(), edit("P-101", "densityMax", 0.85, "not-a-unit"))).toEqual([]);
  });

  it("stops at MAX_SUSPECTS lines", () => {
    const tenfold = plant().map((e) => ({
      ...e,
      design: Object.fromEntries(
        Object.entries(e.design).map(([k, m]) =>
          m && typeof m === "object" && typeof (m as { value: unknown }).value === "number"
            ? [k, { ...(m as object), value: (m as { value: number }).value * 1000 }]
            : [k, m],
        ),
      ),
    }));
    expect(unitSuspects(plant(), tenfold as never).length).toBeLessThanOrEqual(MAX_SUSPECTS);
  });

  it("is returned in the admin page's check result before import (the page: ui-register.test.tsx)", () => {
    const back = readFileSync(new URL("../backend/register.ts", import.meta.url), "utf8");
    expect(back).toContain("suspect: now.error ? [] : unitSuspects(now.items, r.items)");
  });
});

describe("liquidRangeSuspects: liquid properties outside the usual range, with nothing on record", () => {
  const plant = () => loadPlant();
  const set = (tag: string, field: string, value: number, unit: string) =>
    plant().map((e) => (e.tag === tag ? { ...e, design: { ...e.design, [field]: { value, unit, source: "DATASHEET" as const } } } : e));

  it("names a compressibility copied per psi on a first import, which made L-101 closed in look safe", () => {
    const slip = set("L-101", "compressibility", 3.09e-6, "1/Pa");
    const change = { assetTag: "L-101", changeType: "permanent", newSpec: { canBeBlockedIn: true } };
    expect(checkRaw("X", change, slip).allowed).toBe(true);
    expect(checkRaw("X", change, plant()).status).toBe("BLOCK");
    expect(liquidRangeSuspects([], slip)).toEqual([
      "L-101.compressibility: 0.00000309 1/Pa is above the usual range for a liquid (water is about 4.5e-10 1/Pa, a light hydrocarbon about 2e-9); if it is per psi, it is about 4.48e-10 1/Pa, per bar about 3.09e-11 1/Pa",
    ]);
  });

  it("names a bulk modulus in GPa written as MPa, a low expansion coefficient and a specific gravity as kg/m3", () => {
    const k = liquidRangeSuspects([], set("L-101", "bulkModulus", 2.2, "MPa"));
    expect(k).toEqual(["L-101.bulkModulus: 2.2 MPa is below the usual range for a liquid (water is about 2200 MPa (2.2 GPa)); if it is in GPa, it is 2200 MPa"]);
    expect(liquidRangeSuspects([], set("L-101", "thermalExpansionCoeff", 2.1e-6, "1/K"))[0]).toContain("L-101.thermalExpansionCoeff: 0.0000021 1/K is below the usual range for a liquid");
    expect(liquidRangeSuspects([], set("P-101", "densityMax", 0.85, "kg/m3"))[0]).toContain("a specific gravity of 0.85 is about 850 kg/m3");
  });

  it("leaves the demo plant, real liquids and the safe side alone, and fields with a value on record to the ten-times check", () => {
    expect(liquidRangeSuspects([], plant())).toEqual([]);
    expect(liquidRangeSuspects([], set("L-101", "compressibility", 2e-9, "1/Pa"))).toEqual([]);
    expect(liquidRangeSuspects([], set("L-101", "compressibility", 1e-13, "1/Pa"))).toEqual([]);
    expect(liquidRangeSuspects([], set("L-101", "bulkModulus", 2200, "MPa"))).toEqual([]);
    expect(liquidRangeSuspects([], set("P-101", "densityMax", 450, "kg/m3"))).toEqual([]);
    const slip = set("L-101", "compressibility", 3.09e-6, "1/Pa");
    expect(liquidRangeSuspects(plant(), slip)).toEqual([]);
    expect(unitSuspects(plant(), slip)).toEqual(["L-101.compressibility: 4.48e-10 1/Pa → 0.00000309 1/Pa, about 6897 times larger"]);
  });

  it("is returned in the admin page's check result before import (the page: ui-register.test.tsx)", () => {
    const back = readFileSync(new URL("../backend/register.ts", import.meta.url), "utf8");
    expect(back).toContain("outOfRange: liquidRangeSuspects(now.error ? [] : now.items, r.items)");
  });
});

describe("droppedValues: what an import would leave out of an item it keeps", () => {
  const plant = () => loadPlant();
  const without = (tag: string, change: (e: ReturnType<typeof plant>[number]) => ReturnType<typeof plant>[number]) => plant().map((e) => (e.tag === tag ? change(e) : e));

  it("names a dropped alarm, relief valve and downstream item (C3 would take the alarm as absent)", () => {
    const noAlarm = without("V-201", (e) => {
      const { alarmHigh: _a, ...design } = e.design;
      return { ...e, design };
    });
    expect(droppedValues(plant(), noAlarm)).toEqual(["V-201.alarmHigh: 11 barg on record, not in the import"]);
    const noPsv = without("E-101", (e) => {
      const { reliefBasis: _r, ...rest } = e;
      return rest;
    });
    expect(droppedValues(plant(), noPsv)).toEqual(["E-101.reliefBasis.psvTag: PSV-101 on record, not in the import"]);
    expect(droppedValues(plant(), without("P-101", (e) => ({ ...e, downstream: [] })))).toEqual(["P-101.downstream: E-101 on record, not in the import"]);
  });

  it("stays quiet on the same register, a removed item (the diff lists it), a new value, and a field no check reads", () => {
    expect(droppedValues(plant(), plant())).toEqual([]);
    expect(droppedValues(plant(), plant().filter((e) => e.tag !== "V-201"))).toEqual([]);
    const noRange = without("PT-101", (e) => {
      const { rangeMax: _r, ...design } = e.design;
      return { ...e, design };
    });
    expect(droppedValues(plant(), noRange)).toEqual([]);
  });

  it("is returned in the admin page's check result before import (the page: ui-register.test.tsx)", () => {
    const back = readFileSync(new URL("../backend/register.ts", import.meta.url), "utf8");
    expect(back).toContain("dropped: now.error ? [] : droppedValues(now.items, r.items)");
  });
});
