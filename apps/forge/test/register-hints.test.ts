import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readRegister } from "../backend/core/registerCsv.ts";
import { splitValueHint } from "../src/frontend/registerHints.ts";

// Found by hand on the register page (dev 8.15.0), as the admin: a row with "9,5" for a shutoff
// head was answered "Line 3: expected 8 columns, found 9", with nothing saying why.
const csv = [
  "tag,kind,name,field,value,unit,source,ref",
  "P-101,pump,Feed pump,impellerDiameterMm,250,mm,DATASHEET,DS-1",
  "P-101,pump,Feed pump,shutoffHeadM,9,5,m,DATASHEET,DS-1",
].join("\n");

describe("a row split by a comma inside a value", () => {
  it("is explained beside the column count, with the two ways out", () => {
    const errors = readRegister(csv).errors;
    expect(errors.some((e) => /expected 8 columns, found 9/.test(e.message))).toBe(true);
    expect(splitValueHint(errors)).toBe(
      'A row with more columns than the header usually has a comma inside a value: a decimal comma (9,5) or a name with a comma in it. Write 9.5 with a decimal point, or put the value in double quotes ("Feed pump, spare").',
    );
  });

  it("says nothing when no row has too many columns", () => {
    expect(splitValueHint([{ line: 2, message: "expected 8 columns, found 7" }])).toBeUndefined();
    expect(splitValueHint([])).toBeUndefined();
  });

  it("is shown under the problems on the register page", () => {
    const src = readFileSync(new URL("../src/frontend/register.tsx", import.meta.url), "utf8");
    expect(src).toContain("splitValueHint(result.errors)");
  });

  // Seen on the same page: Check, Import and "Show the register in use as CSV" were spread across
  // the full width, the way the panel's buttons were before they were put in an Inline.
  it("keeps the buttons at their own width", () => {
    const src = readFileSync(new URL("../src/frontend/register.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/<Inline>\s*<ButtonGroup>\s*<LoadingButton appearance="primary"/);
  });
});
