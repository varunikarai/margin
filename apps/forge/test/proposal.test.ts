import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn(), writeChangeProperty: vi.fn() }));

import { readChangeProperty, writeChangeProperty } from "../backend/jira.ts";
import { buildChange, equipmentOptions, proposalFromChange } from "../backend/core/proposal.ts";
import { parseChange } from "../backend/core/change.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { getPanel, saveChange } from "../backend/resolvers.ts";

const read = vi.mocked(readChangeProperty);
const write = vi.mocked(writeChangeProperty);

beforeEach(() => {
  read.mockReset();
  write.mockReset();
});

describe("buildChange", () => {
  it("sets only the fields given, with units and sources", () => {
    expect(buildChange({ assetTag: " P-101 ", impellerDiameterMm: "260", shutoffHeadM: "", speedRpm: undefined })).toEqual({
      assetTag: "P-101",
      type: "permanent",
      newSpec: { impellerDiameter: { value: 260, unit: "mm", source: "USER" } },
    });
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

  it("leaves non-numbers for the parser to refuse", () => {
    expect(() => parseChange("X", buildChange({ assetTag: "P-101", impellerDiameterMm: "two hundred" }))).toThrow(/finite number/);
  });

  it("round-trips through proposalFromChange", () => {
    const p = { assetTag: "P-101", changeType: "permanent", impellerDiameterMm: "260", shutoffHeadM: "100", description: "why" };
    expect(proposalFromChange(buildChange(p))).toEqual(p);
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
    expect(write).toHaveBeenCalledWith(
      "MOC-20",
      { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 250, unit: "mm", source: "USER" } } },
      "user",
    );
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
});
