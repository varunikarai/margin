import { beforeEach, describe, expect, it, vi } from "vitest";

// The Jira calls are the only I/O; everything else runs for real (engine included).
// No other change is approved on the project; test/together.test.ts covers the ones that are.
vi.mock("../backend/approved.ts", () => ({ approvedChanges: vi.fn(async () => []) }));
vi.mock("../backend/ledger.ts", () => ({ markPending: vi.fn(async () => {}), markApproved: vi.fn(async () => {}), clearPending: vi.fn(async () => {}), markClosed: vi.fn(async () => {}), ledgerChanges: vi.fn(async () => []) }));
vi.mock("../backend/jira.ts", () => ({ readChangeProperty: vi.fn() }));
// The history store is the other I/O: an in-memory stand-in records what would be stored.
// The searchable copy of the verdict (issue property `margin`) has its own tests in search-property.test.ts.
vi.mock("../backend/search.ts", () => ({ historyForIndex: vi.fn(async () => []), indexVerdict: vi.fn(async () => undefined) }));
vi.mock("../backend/store.ts", () => ({ saveRecord: vi.fn() }));

import { approvedChanges } from "../backend/approved.ts";
import { readChangeProperty } from "../backend/jira.ts";
import { clearPending, markApproved, markPending } from "../backend/ledger.ts";
import { saveRecord } from "../backend/store.ts";
import { run as validate } from "../backend/validator.ts";
import { changeFromInputs, checkChange } from "../backend/action.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";

const read = vi.mocked(readChangeProperty);
const save = vi.mocked(saveRecord);
const change = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const event = (key: string) => ({ issue: { key }, transition: { from: { id: "10032" }, to: { id: "10002" } } });

beforeEach(() => {
  read.mockReset();
  save.mockReset();
  save.mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("workflow validator", () => {
  it("refuses change #1 with the engine's message", async () => {
    read.mockResolvedValue(change("change-1"));
    const r = await validate(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: BLOCK\. P-101: C2 10\.80 barg ≥ E-101 design pressure 10\.00 barg\./m);
    expect(r.errorMessage).toContain("10.7968 barg");
    expect(read).toHaveBeenCalledWith("MOC-3", "app");
  });

  it("allows change #2", async () => {
    read.mockResolvedValue(change("change-2"));
    expect(await validate(event("MOC-4"))).toEqual({ result: true });
  });

  it("puts the change in the ledger as pending before it reads the others, then approved with its record", async () => {
    read.mockResolvedValue(change("change-2"));
    vi.mocked(markPending).mockClear();
    vi.mocked(markApproved).mockClear();
    expect(await validate(event("MOC-4"))).toEqual({ result: true });
    expect(vi.mocked(markPending).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(approvedChanges).mock.invocationCallOrder.at(-1)!);
    expect(markApproved).toHaveBeenCalledWith("MOC-4", change("change-2"), expect.any(String));
  });

  it("refuses when the approved changes cannot be read, and takes the pending entry out", async () => {
    read.mockResolvedValue(change("change-2"));
    vi.mocked(approvedChanges).mockRejectedValueOnce(new Error("MOC has more than 1000 open work items"));
    vi.mocked(clearPending).mockClear();
    const r = await validate(event("MOC-4"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not run");
  });

  it("refuses an approval the ledger cannot record: the next approval must see it", async () => {
    read.mockResolvedValue(change("change-2"));
    vi.mocked(markApproved).mockRejectedValueOnce(new Error("HTTP 503"));
    vi.mocked(clearPending).mockClear();
    const r = await validate(event("MOC-4"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not be added to the changes in force");
    expect(clearPending).toHaveBeenCalledWith("MOC-4");
  });

  it("refuses when the pending entry cannot be written", async () => {
    read.mockResolvedValue(change("change-2"));
    vi.mocked(markPending).mockRejectedValueOnce(new Error("HTTP 503"));
    expect((await validate(event("MOC-4"))).result).toBe(false);
  });

  it("refuses a work item with no change recorded", async () => {
    read.mockResolvedValue(undefined);
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("Margin: NEEDS_DATA");
    expect(r.errorMessage).toContain("no proposed change recorded");
  });

  it("refuses a stored L-101 change whose highest temperature is below the closed-in one, instead of NEEDS_MOC", async () => {
    // Written over REST: the panel save and check_change by tag refuse this pair; C6 would read it as no warming.
    const stored = { assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true, maxTemperature: { value: 20, unit: "degC" } } };
    read.mockResolvedValue(stored);
    const r = await validate(event("MOC-30"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: NEEDS_DATA\. MOC-30: L-101: highest liquid temperature 20 °C is below the temperature it is closed in at \(25 °C on record\)/m);
    expect(save.mock.calls[0]![0]).toMatchObject({ issueKey: "MOC-30", status: "NEEDS_DATA" });
    // By key through the agent tool too: a refusal, not the NEEDS_MOC (allowed) it read as before.
    expect(await checkChange({ issueKey: "MOC-30" })).toMatchObject({
      verdict: "NEEDS_DATA",
      allowedOnApproval: false,
      headline: expect.stringContaining("is below the temperature it is closed in at"),
    });
    // The closed-in temperature named in the change itself counts as well.
    read.mockResolvedValue({ ...stored, newSpec: { ...stored.newSpec, maxTemperature: { value: 30, unit: "degC" }, blockedInTemperature: { value: 35, unit: "degC" } } });
    expect(await checkChange({ issueKey: "MOC-30" })).toMatchObject({ verdict: "NEEDS_DATA", headline: expect.stringContaining("(35 °C in this change)") });
    // A highest temperature above the closed-in one is checked as before.
    read.mockResolvedValue({ ...stored, newSpec: { ...stored.newSpec, maxTemperature: { value: 30, unit: "degC" } } });
    expect(await checkChange({ issueKey: "MOC-30" })).toMatchObject({ verdict: "BLOCK" });
  });

  it("refuses malformed change data instead of guessing", async () => {
    read.mockResolvedValue({ assetTag: "P-101", newSpec: { impellerDiameter: { value: "260", unit: "mm" } } });
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("finite number");
  });

  it("refuses a physically impossible change (engine input error)", async () => {
    read.mockResolvedValue({ assetTag: "P-101", newSpec: { impellerDiameter: { value: 300, unit: "mm" } } });
    const r = await validate(event("MOC-9"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("casing maximum");
  });

  it("fails closed when Jira cannot be read", async () => {
    read.mockRejectedValue(new Error("could not read MOC-3 (HTTP 503)"));
    const r = await validate(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not run for MOC-3");
    expect(r.errorMessage).toContain("HTTP 503");
  });

  it("fails closed on an event without a work item", async () => {
    const r = await validate({} as never);
    expect(r.result).toBe(false);
  });
});

describe("verdict history from the validator", () => {
  it("records every transition check: who, which transition, the input, the plant data and the result", async () => {
    read.mockResolvedValue(change("change-1"));
    await validate({ ...event("MOC-3"), atlassianId: "acc-approver" });
    expect(save).toHaveBeenCalledTimes(1);
    const [rec, plant] = save.mock.calls[0]!;
    expect(rec).toMatchObject({
      issueKey: "MOC-3",
      surface: "validator",
      actor: { accountId: "acc-approver" },
      transition: { from: "10032", to: "10002" },
      change: change("change-1"),
      status: "BLOCK",
      allowed: false,
    });
    expect(plant.length).toBeGreaterThan(0);
  });

  it("refuses an approval it cannot record: no approval without an audit record", async () => {
    read.mockResolvedValue(change("change-2"));
    save.mockRejectedValue(new Error("storage unavailable"));
    const r = await validate(event("MOC-4"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toContain("could not be stored in the history (storage unavailable)");
  });

  it("still refuses a BLOCK with the arithmetic when the record cannot be stored", async () => {
    read.mockResolvedValue(change("change-1"));
    save.mockRejectedValue(new Error("storage unavailable"));
    const r = await validate(event("MOC-3"));
    expect(r.result).toBe(false);
    expect(r.errorMessage).toMatch(/^Margin: BLOCK\./m);
  });
});

describe("check_change action / MCP tool", () => {
  it("maps inputs to a newSpec with units, numeric strings included", () => {
    expect(changeFromInputs({ assetTag: "P-101", impellerDiameterMm: "260" as never, shutoffHeadM: 120 })).toEqual({
      assetTag: "P-101",
      type: "permanent",
      newSpec: {
        impellerDiameter: { value: 260, unit: "mm", source: "USER" },
        shutoffHead: { value: 120, unit: "m", source: "VENDOR" },
      },
    });
  });

  it("returns BLOCK for P-101 and PASS-side for P-102 from direct inputs", async () => {
    const block = await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 });
    expect(block).toMatchObject({ verdict: "BLOCK", allowedOnApproval: false });
    const ok = await checkChange({ assetTag: "P-102", impellerDiameterMm: 260 });
    expect(ok).toMatchObject({ verdict: "NEEDS_MOC", allowedOnApproval: true });
    expect(read).not.toHaveBeenCalled();
  });

  it("returns the arithmetic word for word", async () => {
    const out = (await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 })) as { checks: { check: string; arithmetic: string[] }[] };
    const c2 = out.checks.find((c) => c.check === "C2")!;
    expect(c2.arithmetic).toContain("p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg");
  });

  it("checks the change recorded on a work item, as the user", async () => {
    read.mockResolvedValue(change("change-1"));
    const out = await checkChange({ issueKey: " MOC-3 " });
    expect(out).toMatchObject({ verdict: "BLOCK" });
    expect(read).toHaveBeenCalledWith("MOC-3", "user");
    expect(save.mock.calls[0]![0]).toMatchObject({ issueKey: "MOC-3", surface: "check_change", status: "BLOCK" });
  });

  it("refuses new values given with a work item key instead of returning the stored change's verdict", async () => {
    // MOC-4 records P-102 at 260 mm (allowed). Asked with 300 mm, the key used to win
    // and return NEEDS_MOC, allowed; 300 mm exceeds the casing and is refused by tag.
    read.mockResolvedValue(change("change-2"));
    expect(await checkChange({ assetTag: "P-102", impellerDiameterMm: 300 })).toMatchObject({ verdict: "NEEDS_DATA", allowedOnApproval: false });
    const out = (await checkChange({ issueKey: "MOC-4", impellerDiameterMm: 300 })) as { verdict: string; error: string; allowedOnApproval: boolean };
    expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    expect(out.error).toContain("impellerDiameterMm: given with issueKey MOC-4, so not checked");
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("names every input given beside a key: tag, line and pressure fields, type and a near-miss name", async () => {
    const out = (await checkChange({
      issueKey: "MOC-3", assetTag: "L-101", canBeBlockedIn: false, alarmHighBarg: "9.5", changeType: "temporary", density_max_kg_m3: 1300,
    } as Record<string, unknown>)) as { verdict: string; error: string };
    expect(out.verdict).toBe("ERROR");
    for (const name of ["assetTag", "canBeBlockedIn", "alarmHighBarg", "changeType", "density_max_kg_m3"]) expect(out.error).toContain(name);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses an end date with no change type instead of checking it as permanent (C4 skipped)", async () => {
    expect(await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, changeType: "temporary", expiry: "2020-01-01" })).toMatchObject({ verdict: "BLOCK" });
    const out = (await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, expiry: "2020-01-01" })) as { verdict: string; error: string; allowedOnApproval: boolean };
    expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    expect(out.error).toContain("no change type");
    expect(await checkChange({ assetTag: "P-102", impellerDiameterMm: 250 })).toMatchObject({ verdict: "NEEDS_MOC" });
  });

  it("refuses an end date on a change said to be permanent (C4 would be skipped)", async () => {
    const out = (await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, changeType: "permanent", expiry: "2020-01-01" })) as { verdict: string; error: string; allowedOnApproval: boolean };
    expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    expect(out.error).toContain("given for a permanent change");
  });

  it("still checks by key when the other inputs are blank, as some clients send them", async () => {
    read.mockResolvedValue(change("change-1"));
    expect(await checkChange({ issueKey: "MOC-3", assetTag: "", impellerDiameterMm: " ", description: undefined })).toMatchObject({ verdict: "BLOCK" });
  });

  it("records the caller of a check by key when the invocation names them", async () => {
    read.mockResolvedValue(change("change-1"));
    await checkChange({ issueKey: "MOC-3" }, { principal: { accountId: "acc-agent-user" } });
    expect(save.mock.calls[0]![0].actor).toEqual({ accountId: "acc-agent-user" });
  });

  it("does not record a direct what-if check (no work item)", async () => {
    await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 });
    expect(save).not.toHaveBeenCalled();
  });

  it("tells an agent when a value is ten times or more off the record (the form shows this beside the field)", async () => {
    const out = (await checkChange({ assetTag: "P-101", impellerDiameterMm: 260, densityMaxKgM3: 0.85 })) as Record<string, unknown>;
    // Before the engine's ten-times guard, 0.85 kg/m3 let the headline change through as an allowed NEEDS_MOC.
    expect(out).toMatchObject({ verdict: "NEEDS_DATA", allowedOnApproval: false });
    expect(out["unitCheck"]).toEqual({
      values: ["P-101.densityMax: 850 kg/m3 → 0.85 kg/m3, about 1000 times smaller"],
      instructions: expect.stringContaining("may be in the wrong unit"),
    });
    // The declared tool inputs are the pump fields; the same lines cover any field the payload carries.
    const psi = (await checkChange({ assetTag: "E-101", designPressureBarg: 145 })) as { unitCheck?: { values: string[] } };
    expect(psi.unitCheck?.values[0]).toMatch(/^E-101\.designPressure: 10 barg → 145 barg, about 13 times larger$/);
  });

  it("lists and refuses a suction typed in MPa, which takes C2 at 260 mm from BLOCK to a review", async () => {
    const out = (await checkChange({ assetTag: "P-101", impellerDiameterMm: 260, shutoffHeadM: 111.5, suctionPressureMaxBarg: 0.15 })) as Record<string, unknown>;
    expect(out).toMatchObject({ verdict: "NEEDS_DATA", allowedOnApproval: false });
    expect((out["checks"] as { check: string; status: string }[]).find((c) => c.check === "C2")!.status).toBe("NEEDS_MOC");
    expect((out["unitCheck"] as { values: string[] }).values).toEqual(["P-101.suctionPressureMax: 1.5 barg → 0.15 barg, about 10 times smaller as gauge pressure"]);
  });

  it("adds no unitCheck to a plausible change", async () => {
    expect(await checkChange({ assetTag: "P-101", impellerDiameterMm: 260 })).not.toHaveProperty("unitCheck");
    expect(await checkChange({ assetTag: "E-101", designPressureBarg: 16 })).not.toHaveProperty("unitCheck");
  });

  it("refuses a permanent change carried only in the description (the declared inputs are the pump fields)", async () => {
    // Before: PASS, allowed at Approve, "within the limits checked", with nothing checked.
    expect(await checkChange({ assetTag: "E-101", description: "raise the alarm to 9.5 barg" })).toEqual({
      verdict: "ERROR",
      error: "the change sets no design value; a description is recorded, never checked. Enter the new value in its field",
      allowedOnApproval: false,
    });
  });

  it("refuses a misnamed input instead of dropping it and checking the rest without it", async () => {
    // densityKgM3 for densityMaxKgM3: dropped, P-101 at 260 mm alone is BLOCK, and the caller would read that as the density checked.
    expect(await checkChange({ assetTag: "P-101", impellerDiameterMm: 260, densityKgM3: 85 } as never)).toEqual({
      verdict: "ERROR",
      error: '"densityKgM3" is not an input; the field is "densityMaxKgM3". Check again with that name, or the value is not checked.',
      allowedOnApproval: false,
    });
    for (const [given, meant] of [["shutoffHead", "shutoffHeadM"], ["impellerdiametermm", "impellerDiameterMm"], ["designPressurePsig", "designPressureBarg"], ["maxTemperature", "maxTemperatureC"], ["assettag", "assetTag"], ["set_pressure", "setPressureBarg"], ["speed_rpm", "speedRpm"], ["impeller-diameter-mm", "impellerDiameterMm"], ["alarm high", "alarmHighBarg"], ["asset_tag", "assetTag"]]) {
      const out = (await checkChange({ assetTag: "P-101", [given!]: 1 } as never)) as { error?: string };
      expect(out.error).toContain(`"${given}" is not an input; the field is "${meant}"`);
    }
    // snake_case beside a field that is read: dropped, P-101 at its own speed passed, though 1300 kg/m3 gives 13.6 barg against E-101's 10.
    expect(await checkChange({ assetTag: "P-101", speedRpm: 2950, density_max_kg_m3: 1300 } as never)).toMatchObject({
      verdict: "ERROR",
      error: expect.stringContaining('"density_max_kg_m3" is not an input; the field is "densityMaxKgM3"'),
    });
    expect(await checkChange({ assetTag: "P-101", speedRpm: 2950, densityMaxKgM3: 1300 })).toMatchObject({ verdict: "BLOCK" });
    // Keys that look like no field (the platform's own) and blank values are left alone.
    expect(await checkChange({ assetTag: "P-101", impellerDiameterMm: 260, cloudId: "x", densityKgM3: "" } as never)).toMatchObject({ verdict: "BLOCK" });
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses near misses with brackets, commas, slashes or full-width letters, and names that carry a value no input reads", async () => {
    // Each was dropped and the rest checked: P-601 at its own impeller passed, though 2000 kg/m3 goes past V-601's
    // design pressure (8.05 barg against 8.00), and the flow on record for PSV-601 is for the lighter liquid, so it cannot be confirmed.
    const dense = await checkChange({ assetTag: "P-601", impellerDiameterMm: 160, densityMaxKgM3: 2000 });
    expect(dense).toMatchObject({
      verdict: "NEEDS_DATA",
      headline: "P-601: cannot be confirmed with the data on record. C2 8.05 barg ≥ V-601 design pressure 8.00 barg.",
    });
    for (const [given, meant] of [["Density Max (kg/m3)", "densityMaxKgM3"], ["maxDensity_kg/m3", "densityMaxKgM3"], ["speed (rpm)", "speedRpm"], ["trip high-high, barg", "tripHighHighBarg"], ["ＩmpellerDiameterMm", "impellerDiameterMm"]]) {
      const out = (await checkChange({ assetTag: "P-601", impellerDiameterMm: 160, [given!]: 2000 } as never)) as { verdict: string; error?: string };
      expect(out.verdict).toBe("ERROR");
      expect(out.error).toContain(`"${given}" is not an input; the field is "${meant}"`);
    }
    for (const given of ["specificGravity", "SG", "vendorHead", "relief_set", "flow_m3h"]) {
      const out = (await checkChange({ assetTag: "P-601", impellerDiameterMm: 160, [given]: 2 } as never)) as { verdict: string; allowedOnApproval: boolean; error?: string };
      expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
      expect(out.error).toContain(`"${given}": not an input of this tool, so not checked`);
    }
    // Beside a key, the same names are refused instead of answering with the stored change's verdict.
    for (const given of ["Impeller Diameter (mm)", "specificGravity"]) {
      expect(await checkChange({ issueKey: "MOC-4", [given]: 300 } as never)).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    }
    // The platform's own keys still pass.
    expect(await checkChange({ assetTag: "P-601", impellerDiameterMm: 160, cloudId: "x", installContext: "ari:cloud:jira::site/x", accountId: "a", expiresAt: 1797500000 } as never)).toMatchObject({ verdict: "PASS" });
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses an end date, a suction or a temperature given under another name, instead of checking without it", async () => {
    // The end date was dropped and the change checked as permanent: allowed, where its real end date is BLOCK (C4).
    expect(await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, changeType: "temporary", expiry: "2020-01-01" })).toMatchObject({ verdict: "BLOCK" });
    for (const given of ["endDate", "expiryDate", "expires", "end_date", "approved until"]) {
      const out = (await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, [given]: "2020-01-01" } as never)) as { verdict: string; error?: string };
      expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
      expect(out.error).toContain(`"${given}" is not an input; the field is "expiry"`);
    }
    for (const given of ["suction", "maxTemp", "tempC"]) {
      const out = (await checkChange({ assetTag: "P-102", impellerDiameterMm: 250, [given]: 9 } as never)) as { verdict: string; error?: string };
      expect(out).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
      expect(out.error).toContain(`"${given}": not an input of this tool, so not checked`);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a field the equipment does not have, as the panel save does, instead of checking only the rest", async () => {
    expect(await checkChange({ assetTag: "P-101", impellerDiameterMm: 260, setPressureBarg: 50 })).toEqual({
      verdict: "ERROR",
      error: "Relief valve set pressure (barg): not a field of P-101 (a pump). Check again without it, or name the equipment it belongs to.",
      allowedOnApproval: false,
    });
    expect(await checkChange({ assetTag: "E-101", densityMaxKgM3: 850 })).toMatchObject({ verdict: "ERROR", allowedOnApproval: false });
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a highest temperature below the closed-in one, which C6 reads as no warming, as the panel save does", async () => {
    expect(await checkChange({ assetTag: "L-101", canBeBlockedIn: "yes", maxTemperatureC: 20 })).toMatchObject({
      verdict: "ERROR",
      error: expect.stringContaining("L-101: highest liquid temperature 20 °C is below the temperature it is closed in at (25 °C on record)"),
      allowedOnApproval: false,
    });
    expect(await checkChange({ assetTag: "L-101", canBeBlockedIn: "yes", maxTemperatureC: 30 })).toMatchObject({ verdict: "BLOCK" });
    expect(save).not.toHaveBeenCalled();
  });

  it("answers NEEDS_DATA when no values are given", async () => {
    expect(await checkChange({ assetTag: "P-101" })).toMatchObject({ verdict: "NEEDS_DATA", allowedOnApproval: false });
  });

  it("reports an error, never a verdict, when Jira fails", async () => {
    read.mockRejectedValue(new Error("HTTP 500"));
    expect(await checkChange({ issueKey: "MOC-3" })).toEqual({ verdict: "ERROR", error: "HTTP 500", allowedOnApproval: false });
  });
});
