import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  JiraError: class JiraError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

// The panel also reads the package link and the C4 clock (app properties) and stores a
// verdict record. Without these, each test passed through the "could not store / could
// not read" paths and printed `No "JiraError" export is defined on the mock`.
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({
  JiraError: h.JiraError,
  readChangeProperty: vi.fn(),
  writeChangeProperty: vi.fn(),
  jiraJson: vi.fn(async () => {
    throw new h.JiraError("not found", 404);
  }),
}));
vi.mock("../backend/store.ts", () => ({ listRecords: vi.fn(async () => []), saveRecord: vi.fn(), getPackageRef: vi.fn(async () => undefined) }));

import { readChangeProperty, writeChangeProperty } from "../backend/jira.ts";
import { saveRecord } from "../backend/store.ts";
import { PROPOSAL_FIELDS, buildChange, equipmentOptions, fieldsNotFor, misnamedInputs, overStored, proposalFromChange, temperatureOrderError } from "../backend/core/proposal.ts";
import { ChangeDataError, parseChange } from "../backend/core/change.ts";
import { assessRaw } from "../backend/check.ts";
import { checkRaw } from "../backend/core/run.ts";
import { magnitudeWarning } from "../src/frontend/magnitude.ts";
import { shutoffHeadHelper } from "../src/frontend/next.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { getPanel, saveChange } from "../backend/resolvers.ts";

const read = vi.mocked(readChangeProperty);
const write = vi.mocked(writeChangeProperty);

beforeEach(() => {
  read.mockReset();
  write.mockReset();
  vi.mocked(saveRecord).mockReset();
});

describe("buildChange", () => {
  it("sets only the fields given, with units and sources", () => {
    expect(buildChange({ assetTag: " P-101 ", impellerDiameterMm: "260", shutoffHeadM: "", speedRpm: undefined })).toEqual({
      assetTag: "P-101",
      type: "permanent",
      newSpec: { impellerDiameter: { value: 260, unit: "mm", source: "USER" } },
    });
  });

  it("refuses a negative flow at relieving pressure, which no pump delivers", () => {
    expect(() => buildChange({ assetTag: "P-101", flowAtRelievingPressureM3h: "-5" })).toThrow(/cannot deliver a negative flow \(-5\)/);
    expect(buildChange({ assetTag: "P-101", flowAtRelievingPressureM3h: "0" })["newSpec"]).toEqual({ flowAtRelievingPressure: { value: 0, unit: "m3/h", source: "VENDOR" } });
  });

  it("marks a typed shutoff head as a vendor value", () => {
    const c = buildChange({ assetTag: "P-101", shutoffHeadM: 100 });
    expect(c["newSpec"]).toEqual({ shutoffHead: { value: 100, unit: "m", source: "VENDOR" } });
  });

  it("records a temporary change with its end date and description", () => {
    const c = buildChange({ assetTag: "E-101", changeType: "temporary", expiry: "2026-12-20", description: " hose bypass " });
    expect(c).toEqual({ assetTag: "E-101", type: "temporary", expiry: "2026-12-20", newSpec: { notes: "hose bypass" } });
    expect(parseChange("X", c).type).toBe("temporary");
  });

  it("refuses a permanent change with only a description, which would otherwise PASS on nothing checked", () => {
    for (const changeType of [undefined, "", "permanent"]) {
      expect(() => buildChange({ assetTag: "E-101", changeType, description: "raise the alarm to 9.5 barg" })).toThrow(
        /sets no design value; a description is recorded, never checked/,
      );
    }
    // With a value, or as a temporary change (C4 checks its end date), the description is kept.
    expect(buildChange({ assetTag: "E-101", alarmHighBarg: 9.5, description: "raise the alarm" })["newSpec"]).toMatchObject({ notes: "raise the alarm" });
    expect(buildChange({ assetTag: "E-101", changeType: "temporary", expiry: "2026-12-20", description: "hose bypass" })["newSpec"]).toEqual({ notes: "hose bypass" });
  });

  it("leaves non-numbers for the parser to refuse", () => {
    expect(() => parseChange("X", buildChange({ assetTag: "P-101", impellerDiameterMm: "two hundred" }))).toThrow(/finite number/);
  });

  it("round-trips through proposalFromChange", () => {
    const p = { assetTag: "P-101", changeType: "permanent", impellerDiameterMm: "260", shutoffHeadM: "100", description: "why" };
    expect(proposalFromChange(buildChange(p))).toEqual(p);
  });
});

describe("a re-save from the form keeps what the person did not touch", () => {
  // Each of these was refused as stored and came back allowed after a re-save that only fixed the description.
  const cases: [string, Record<string, unknown>, string][] = [
    ["a design pressure stored in psig", { assetTag: "E-101", type: "permanent", newSpec: { designPressure: { value: 145, unit: "psig", source: "DATASHEET", ref: "U-1A" } } }, "BLOCK"],
    ["a shutoff head marked ESTIMATE", { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 245, unit: "mm", source: "USER" }, shutoffHead: { value: 100, unit: "m", source: "ESTIMATE" } } }, "NEEDS_DATA"],
    ["an impeller stored in inches", { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 10.2, unit: "in", source: "USER" } } }, "BLOCK"],
    ["a flow at relieving pressure the form has no field for", { assetTag: "P-201A", type: "permanent", newSpec: { impellerDiameter: { value: 330, unit: "mm", source: "USER" }, shutoffHead: { value: 230, unit: "m", source: "VENDOR" }, flowAtRelievingPressure: { value: 250, unit: "m3/h", source: "VENDOR" } } }, "BLOCK"],
  ];

  for (const [what, stored, status] of cases) {
    it(`keeps ${what}`, () => {
      const form = { ...proposalFromChange(stored), description: "typo fixed" };
      const saved = overStored(buildChange(form), stored);
      const spec = saved["newSpec"] as Record<string, unknown>;
      for (const [k, v] of Object.entries(stored["newSpec"] as Record<string, unknown>)) expect(spec[k]).toEqual(v);
      expect(spec["notes"]).toBe("typo fixed");
      expect(checkRaw("MOC-30", saved, loadPlant()).status).toBe(status);
    });
  }

  it("shows a stored value in the form's unit", () => {
    expect(proposalFromChange(cases[0]![1]).designPressureBarg).toBe("9.997398075");
    expect(proposalFromChange(cases[2]![1]).impellerDiameterMm).toBe("259.08");
  });

  it("follows the form for a value the person changed or cleared, and never carries oldSpec", () => {
    const stored = { ...cases[1]![1], oldSpec: { shutoffHead: { value: 100, unit: "m" } } };
    const changed = overStored(buildChange({ assetTag: "P-101", impellerDiameterMm: "245", shutoffHeadM: "104" }), stored);
    expect((changed["newSpec"] as Record<string, unknown>)["shutoffHead"]).toEqual({ value: 104, unit: "m", source: "VENDOR" });
    expect(changed).not.toHaveProperty("oldSpec");
    const cleared = overStored(buildChange({ assetTag: "P-101", impellerDiameterMm: "245" }), stored);
    expect(cleared["newSpec"]).not.toHaveProperty("shutoffHead");
  });

  it("carries nothing over to other equipment", () => {
    const moved = overStored(buildChange({ assetTag: "P-102", impellerDiameterMm: "250" }), cases[3]![1]);
    expect(moved["newSpec"]).toEqual({ impellerDiameter: { value: 250, unit: "mm", source: "USER" } });
  });
});

describe("equipmentOptions", () => {
  it("lists every item with its current design values", () => {
    const opts = equipmentOptions(loadPlant());
    const p101 = opts.find((o) => o.tag === "P-101")!;
    expect(p101.label).toBe("P-101 · Feed pump P-101");
    expect(p101.current).toMatchObject({ impellerDiameterMm: "240 mm", speedRpm: "2950 rpm", shutoffHeadM: "95 m" });
    expect(opts.map((o) => o.tag)).toEqual(loadPlant().map((e) => e.tag));
  });

  it("shows a value recorded in another unit in the form's unit first, so the unit warning compares like with like", () => {
    const plant = loadPlant().map((e) =>
      e.tag === "P-101" ? { ...e, design: { ...e.design, suctionPressureMax: { value: 21.8, unit: "psig", source: "DATASHEET" as const }, impellerDiameter: { value: 9.449, unit: "in", source: "DATASHEET" as const } } } : e,
    );
    const p101 = equipmentOptions(plant).find((o) => o.tag === "P-101")!;
    expect(p101.current["suctionPressureMaxBarg"]).toBe("1.50306 barg (recorded as 21.8 psig)");
    expect(p101.current["impellerDiameterMm"]).toBe("240.005 mm (recorded as 9.449 in)");
    // The shutoff head helper wraps the impeller text; it reads once as "on record".
    expect(shutoffHeadHelper(p101.current)).toBe("On record now: 95 m, for the 240.005 mm (recorded as 9.449 in) impeller on record");
    // A correct 1.5 barg is not "a tenth of the design value"; 0.15 still is.
    expect(magnitudeWarning("suctionPressureMaxBarg", "1.5", p101.current["suctionPressureMaxBarg"])).toBeNull();
    expect(magnitudeWarning("suctionPressureMaxBarg", "0.15", p101.current["suctionPressureMaxBarg"])).toContain("MPa");
  });
});

describe("panel resolvers", () => {
  it("shows an empty state when no change is recorded", async () => {
    read.mockResolvedValue(undefined);
    const r = await getPanel("MOC-20");
    expect(r.assessment).toBeNull();
    expect(r.proposal).toBeNull();
    expect(r.equipment.length).toBeGreaterThan(0);
  });

  it("saves a valid change as the user and returns its verdict", async () => {
    const r = await saveChange("MOC-20", { assetTag: "P-101", impellerDiameterMm: "250" });
    expect("assessment" in r && r.assessment?.status).toBe("BLOCK");
    // The verdict record is stored, not skipped on an error.
    expect(saveRecord).toHaveBeenCalledTimes(1);
    expect(r).not.toHaveProperty("recordError");
    expect(write).toHaveBeenCalledWith(
      "MOC-20",
      { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 250, unit: "mm", source: "USER" } } },
      "user",
    );
  });

  it("re-saves over the stored change as the user, keeping a value the form did not touch", async () => {
    const stored = { assetTag: "E-101", type: "permanent", newSpec: { designPressure: { value: 145, unit: "psig", source: "DATASHEET" } } };
    read.mockResolvedValue(stored);
    const r = await saveChange("MOC-22", { ...proposalFromChange(stored), description: "typo fixed" });
    expect(read).toHaveBeenCalledWith("MOC-22", "user");
    expect(write).toHaveBeenCalledWith("MOC-22", { ...stored, newSpec: { ...stored.newSpec, notes: "typo fixed" } }, "user");
    expect("assessment" in r && r.assessment?.status).toBe("BLOCK");
  });

  it("refuses and does not store an empty or malformed change", async () => {
    expect(await saveChange("MOC-20", { assetTag: "P-101" })).toEqual({ error: "newSpec is empty: the change sets nothing" });
    expect(await saveChange("MOC-20", {})).toMatchObject({ error: expect.stringContaining("assetTag") });
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses and does not store a physically impossible change", async () => {
    const r = await saveChange("MOC-20", { assetTag: "P-101", impellerDiameterMm: "300" });
    expect(r).toMatchObject({ error: expect.stringContaining("casing maximum") });
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a temporary change with an impossible date", async () => {
    const r = await saveChange("MOC-20", { assetTag: "E-101", changeType: "temporary", expiry: "2026-02-30", description: "x" });
    expect(r).toMatchObject({ error: expect.stringContaining("calendar date") });
    expect(write).not.toHaveBeenCalled();
  });

  it("saves a relief valve set pressure from the form, and C3 refuses it above design", async () => {
    const r = await saveChange("MOC-21", { assetTag: "PSV-101", setPressureBarg: "10.5" });
    expect(write).toHaveBeenCalledWith(
      "MOC-21",
      { assetTag: "PSV-101", type: "permanent", newSpec: { setPressure: { value: 10.5, unit: "barg", source: "USER" } } },
      "user",
    );
    expect("assessment" in r && r.assessment?.status).toBe("BLOCK");
    expect("assessment" in r && r.assessment?.checks.find((c) => c.checkId === "C3")?.status).toBe("BLOCK");
  });
});

describe("setpoint fields", () => {
  it("show the current design and set pressures beside the form", () => {
    const opts = equipmentOptions(loadPlant());
    expect(opts.find((o) => o.tag === "E-101")!.current).toMatchObject({ designPressureBarg: "10 barg" });
    expect(opts.find((o) => o.tag === "PSV-101")!.current).toMatchObject({ setPressureBarg: "10 barg" });
  });

  it("round-trip through the stored change", () => {
    const p = { assetTag: "E-101", changeType: "permanent", alarmHighBarg: "9", tripHighHighBarg: "9.5" };
    expect(proposalFromChange(buildChange(p))).toEqual(p);
  });

  it("belong to the right kinds of equipment", () => {
    const kinds = Object.fromEntries(PROPOSAL_FIELDS.map((f) => [f.key, f.kinds as readonly string[]]));
    expect(kinds["setPressureBarg"]).toEqual(["psv"]);
    expect(kinds["alarmHighBarg"]).toContain("vessel");
    expect(kinds["impellerDiameterMm"]).toEqual(["pump"]);
  });
});

describe("line fields for C6 (trapped liquid)", () => {
  it("turn yes / no into the boolean C6 reads, and typed values into measured ones", () => {
    const c = buildChange({ assetTag: "L-101", canBeBlockedIn: "Yes", maxTemperatureC: "55", blockedInPressureBarg: "4" });
    expect(c["newSpec"]).toEqual({
      canBeBlockedIn: true,
      maxTemperature: { value: 55, unit: "degC", source: "USER" },
      blockedInPressure: { value: 4, unit: "barg", source: "USER" },
    });
    expect(buildChange({ assetTag: "L-101", canBeBlockedIn: "no" })["newSpec"]).toEqual({ canBeBlockedIn: false });
    expect(buildChange({ assetTag: "L-101", canBeBlockedIn: true })["newSpec"]).toEqual({ canBeBlockedIn: true });
    expect(buildChange({ assetTag: "L-101", canBeBlockedIn: "", maxTemperatureC: "40" })["newSpec"]).toEqual({
      maxTemperature: { value: 40, unit: "degC", source: "USER" },
    });
  });

  it("refuse an answer that is not yes or no instead of guessing", () => {
    expect(() => buildChange({ assetTag: "L-101", canBeBlockedIn: "maybe" })).toThrow(ChangeDataError);
  });

  it("round-trip through the stored change", () => {
    const p = { assetTag: "L-101", changeType: "permanent", canBeBlockedIn: "yes", maxTemperatureC: "55" };
    expect(proposalFromChange(buildChange(p))).toEqual(p);
  });

  it("show what the register records now beside the form, only for lines and exchangers", () => {
    const opts = equipmentOptions(loadPlant());
    expect(opts.find((o) => o.tag === "L-101")!.current).toMatchObject({
      canBeBlockedIn: "no",
      blockedInPressureBarg: "3 barg",
      maxTemperatureC: "30 °C",
    });
    expect(opts.find((o) => o.tag === "P-101")!.current["canBeBlockedIn"]).toBeUndefined();
    const kinds = Object.fromEntries(PROPOSAL_FIELDS.map((f) => [f.key, f.kinds as readonly string[]]));
    expect(kinds["maxTemperatureC"]).toEqual(["line", "exchanger"]);
    expect(kinds["blockedInPressureBarg"]).toEqual(["line", "exchanger"]);
  });

  // C6-1.3.0 runs on an exchanger shell, so the form must be able to answer the question it asks.
  it("answer C6 for an exchanger shell: E-101 rerated asks whether it can be closed in, and No settles it", () => {
    const status = (raw: Record<string, unknown>) => checkRaw("X", raw, loadPlant()).checks.find((c) => c.checkId === "C6")?.status;
    expect(status(buildChange({ assetTag: "E-101", designPressureBarg: "12" }))).toBe("NEEDS_DATA");
    expect(status(buildChange({ assetTag: "E-101", designPressureBarg: "12", canBeBlockedIn: "no" }))).toBe("PASS");
    expect(fieldsNotFor({ assetTag: "E-101", canBeBlockedIn: "no", maxTemperatureC: "40" }, "exchanger")).toEqual([]);
  });

  it("let a person reach the Williams pattern from the form: L-101 closed in at both ends is refused by C6", () => {
    const raw = buildChange({ assetTag: "L-101", canBeBlockedIn: "yes" });
    const a = checkRaw("MOC-X", raw, loadPlant());
    const c6 = a.checks.find((c) => c.checkId === "C6")!;
    expect(c6.status).toBe("BLOCK");
    expect(a.status).toBe("BLOCK");
    expect(a.headline).toContain("36.82 barg");
  });

  it("take the pump flow a relief valve has to carry: the one value that answers C5's question about a raised flow", () => {
    const dense = { assetTag: "P-601", densityMaxKgM3: 2000 };
    const verdict = (input: object) => checkRaw("X", buildChange(input), loadPlant());
    expect(verdict(dense)).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    expect(verdict({ ...dense, flowAtRelievingPressureM3h: "11" })).toMatchObject({ status: "NEEDS_MOC", allowed: true });
    expect(verdict({ ...dense, flowAtRelievingPressureM3h: 13 })).toMatchObject({ status: "BLOCK", allowed: false }); // PSV-601 is rated 12 m3/h
    expect(misnamedInputs({ flowAtRelievingPressure: 11 })).toEqual([{ given: "flowAtRelievingPressure", meant: "flowAtRelievingPressureM3h" }]);
    expect(magnitudeWarning("flowAtRelievingPressureM3h", "-1", undefined)).toContain("not a possible flow");
    expect(magnitudeWarning("flowAtRelievingPressureM3h", "0", "10 m3/h")).toBeNull();
    expect(magnitudeWarning("flowAtRelievingPressureM3h", "180", "10 m3/h")).toContain("ten times or more above");
  });
});

describe("saving a line change from the panel", () => {
  it("returns the refusal as a message when the yes/no answer is not yes or no", async () => {
    const r = await saveChange("MOC-9", { assetTag: "L-101", canBeBlockedIn: "perhaps" });
    expect(r).toEqual({ error: expect.stringContaining("answer yes or no") });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("a highest temperature below the closed-in one", () => {
  // C6 reads it as no warming: L-101 (closed in at 25 °C on record) with 20 °C came back allowed instead of BLOCK at 36.82 barg.
  it("is named against the record, and equal or higher is left alone", () => {
    const plant = loadPlant();
    const low = buildChange({ assetTag: "L-101", canBeBlockedIn: "yes", maxTemperatureC: "20" });
    expect(checkRaw("MOC-X", low, plant).allowed).toBe(true);
    expect(temperatureOrderError(low, plant)).toBe(
      "L-101: highest liquid temperature 20 °C is below the temperature it is closed in at (25 °C on record). The highest temperature includes that one, so the check would read no warming. Correct the value, or the closed-in temperature in the register.",
    );
    for (const t of ["25", "60"]) expect(temperatureOrderError(buildChange({ assetTag: "L-101", canBeBlockedIn: "yes", maxTemperatureC: t }), plant)).toBeNull();
    expect(temperatureOrderError(buildChange({ assetTag: "L-101", canBeBlockedIn: "yes" }), plant)).toBeNull();
    // A closed-in temperature in the change itself (over REST) is compared instead, in SI.
    const raw = { assetTag: "L-101", newSpec: { maxTemperature: { value: 300, unit: "K", source: "USER" }, blockedInTemperature: { value: 40, unit: "degC", source: "USER" } } };
    expect(temperatureOrderError(raw, plant)).toContain("(40 °C in this change)");
  });

  // Only a change written over REST can set the closed-in temperature. With 50 °C against L-101's
  // 30 °C highest on record, C6 read no warming and the gate allowed the line it blocks at 36.82 barg.
  it("is named when the change raises the closed-in temperature above the highest one on record", () => {
    const plant = loadPlant();
    const at = (value: number) => ({ assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true, blockedInTemperature: { value, unit: "degC", source: "USER" } } });
    expect(checkRaw("MOC-X", at(50), plant).allowed).toBe(true);
    expect(temperatureOrderError(at(50), plant)).toBe(
      "L-101: highest liquid temperature 30 °C on record is below the temperature it is closed in at (50 °C in this change). The highest temperature includes that one, so the check would read no warming. Correct the value, or give the new highest temperature too.",
    );
    expect(assessRaw("MOC-X", at(50), plant)).toMatchObject({ status: "NEEDS_DATA", allowed: false });
    expect(temperatureOrderError(at(30), plant)).toBeNull();
    expect(temperatureOrderError(at(20), plant)).toBeNull();
  });

  it("is refused by the panel save instead of being stored", async () => {
    const r = await saveChange("MOC-9", { assetTag: "L-101", canBeBlockedIn: "yes", maxTemperatureC: "20" });
    expect(r).toEqual({ error: expect.stringContaining("L-101: highest liquid temperature 20 °C is below the temperature it is closed in at") });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("fields from another kind of equipment", () => {
  it("are named: an impeller on a line, a closed-in answer on a pump", () => {
    expect(fieldsNotFor({ assetTag: "L-101", impellerDiameterMm: "245", canBeBlockedIn: "yes" }, "line")).toEqual(["Impeller diameter (mm)"]);
    expect(fieldsNotFor({ assetTag: "P-101", impellerDiameterMm: "260", canBeBlockedIn: "yes", maxTemperatureC: "40" }, "pump")).toEqual([
      "Highest liquid temperature (°C)",
      "Can be closed in at both ends",
    ]);
    expect(fieldsNotFor({ assetTag: "E-101", designPressureBarg: "12", description: "rerate" }, "exchanger")).toEqual([]);
  });

  it("are refused by the panel save instead of being stored on the wrong item", async () => {
    const r = await saveChange("MOC-9", { assetTag: "L-101", impellerDiameterMm: "245", canBeBlockedIn: "yes" });
    expect(r).toEqual({ error: expect.stringContaining("Impeller diameter (mm): not a field of L-101 (a line)") });
    expect(write).not.toHaveBeenCalled();
  });

});
