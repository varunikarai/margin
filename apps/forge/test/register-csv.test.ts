import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { units } from "@margin/engine";
import { FIELD_KINDS, REGISTER_COLUMNS, diffRegister, parseCsv, readRegister, writeRegister } from "../backend/core/registerCsv.ts";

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
    ["a short row", csv("P-1,pump,,speed"), /expected 8 columns/],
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

  it("reports the line of the bad row", () => {
    const r = readRegister(csv(PSV, "P-1,pump,,speed,fast,rpm,,"));
    expect(r.errors).toEqual([{ line: 3, message: 'P-1.speed: "fast" is not a number' }]);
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
