import { describe, expect, it } from "vitest";
import type { Equipment } from "@margin/engine";
import { assessRaw } from "../backend/core/assess.ts";
import { checkRaw } from "../backend/core/run.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import {
  type VerdictRecord,
  approvalNotice,
  approvalState,
  describeChange,
  buildRecord,
  canonicalJson,
  changeHash,
  hashOf,
  needsViewRecord,
  replay,
  viewRecordId,
} from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";

const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change;
const plant = loadPlant();

function record(raw: unknown, over: Partial<Parameters<typeof buildRecord>[0]> = {}, at = new Date("2026-12-03T10:00:00Z")) {
  const assessment = checkRaw("MOC-13", raw, plant, at);
  return buildRecord({
    issueKey: "MOC-13",
    surface: "validator",
    actor: { accountId: "acc-1" },
    raw,
    plant,
    assessment,
    ...over,
  });
}

describe("canonical hashing", () => {
  it("does not depend on key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe('{"a":{"c":[3,{"e":2,"f":1}],"d":2},"b":1}');
    expect(hashOf({ x: 1, y: 2 })).toBe(hashOf({ y: 2, x: 1 }));
  });

  it("changes when a value changes", () => {
    expect(hashOf(demo("change-1"))).not.toBe(hashOf(demo("change-2")));
  });

  it("is a sha256 hex digest", () => {
    expect(hashOf(null)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("changeHash", () => {
  it("is the same for the same change written two ways", () => {
    const seeded = demo("change-2");
    const typed = { assetTag: " P-102", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm", source: "USER" } } };
    expect(changeHash(typed)).toBe(changeHash(seeded));
  });

  it("differs when a design value differs", () => {
    expect(changeHash(demo("change-1"))).not.toBe(changeHash(demo("change-2")));
  });

  it("falls back to the raw JSON for a change that does not parse", () => {
    expect(changeHash({ assetTag: 7 })).toBe(hashOf({ assetTag: 7 }));
    expect(changeHash(undefined)).toBe(hashOf(null));
  });
});

describe("buildRecord", () => {
  it("keeps everything an auditor needs to re-do the check", () => {
    const r = record(demo("change-1"));
    expect(r).toMatchObject({
      issueKey: "MOC-13",
      at: "2026-12-03T10:00:00.000Z",
      surface: "validator",
      actor: { accountId: "acc-1" },
      change: demo("change-1"),
      changeHash: changeHash(demo("change-1")),
      plantHash: hashOf(plant),
      status: "BLOCK",
      allowed: false,
      engineVersion: expect.stringMatching(/\d+\.\d+\.\d+/),
    });
    expect(r.checks.map((c) => [c.checkId, c.status])).toEqual([
      ["C1", "NEEDS_MOC"],
      ["C2", "BLOCK"],
      ["C5", "BLOCK"],
    ]);
    expect(r.checks.find((c) => c.checkId === "C2")!.formulaVersion).not.toBe("");
    expect(r.checks.find((c) => c.checkId === "C2")!.arithmetic.join("\n")).toContain("10.7968 barg");
    expect(r.limits[0]).toMatchObject({ checkId: "C2", limit: 10, unit: "barg", exceeded: true });
    expect(r.id).toMatch(/^MOC-13:2026-12-03T10:00:00\.000Z:/);
  });

  it("records an item with no change as refused NEEDS_DATA", () => {
    const r = record(undefined);
    expect(r).toMatchObject({ status: "NEEDS_DATA", allowed: false, change: null, changeHash: changeHash(null) });
  });

  it("keeps the transition when the validator ran", () => {
    const r = record(demo("change-2"), { transition: { from: "10032", to: "10002" } });
    expect(r.transition).toEqual({ from: "10032", to: "10002" });
    expect(r.allowed).toBe(true);
  });
});

describe("replay", () => {
  it("reproduces a stored BLOCK exactly from its own input and plant data", () => {
    const r = record(demo("change-1"));
    const out = replay(r, plant, new Date("2026-12-20T00:00:00Z"));
    expect(out.reproduced).toBe(true);
    expect(out.differences).toEqual([]);
    expect(out.replayed.status).toBe("BLOCK");
    expect(out.today.status).toBe("BLOCK");
    expect(out.todayMatches).toBe(true);
  });

  it("replays a temporary change at the instant it was recorded, and says today's clock differs", () => {
    const temp = { ...demo("change-5"), expiry: "2026-12-31" };
    const r = record(temp, {}, new Date("2026-12-03T10:00:00Z"));
    expect(r.status).not.toBe("BLOCK");
    const out = replay(r, plant, new Date("2027-01-05T00:00:00Z"));
    expect(out.reproduced).toBe(true);
    expect(out.today.status).not.toBe(r.status);
    expect(out.todayMatches).toBe(false);
  });

  it("catches a stored verdict that does not follow from its inputs", () => {
    const r: VerdictRecord = { ...record(demo("change-1")), status: "PASS", allowed: true };
    const out = replay(r, plant);
    expect(out.reproduced).toBe(false);
    expect(out.differences).toContain("verdict: recorded PASS, replay gives BLOCK");
    expect(out.differences).toContain("approval: recorded allowed, replay gives refused");
  });

  it("catches a stored input that does not match its hash", () => {
    const r: VerdictRecord = { ...record(demo("change-1")), change: demo("change-6") };
    expect(replay(r, plant).differences).toContain("change: stored input does not match the recorded hash");
  });

  it("accepts a record hashed by the older raw-JSON rule", () => {
    const base = record(demo("change-1"));
    expect(replay({ ...base, changeHash: hashOf(base.change) }, plant).reproduced).toBe(true);
  });

  it("catches changed arithmetic in one check", () => {
    const base = record(demo("change-1"));
    const r: VerdictRecord = {
      ...base,
      checks: base.checks.map((c) => (c.checkId === "C2" ? { ...c, arithmetic: ["p_max = 9.0 barg"] } : c)),
    };
    const out = replay(r, plant);
    expect(out.reproduced).toBe(false);
    expect(out.differences.some((d) => d.startsWith("C2 arithmetic"))).toBe(true);
  });

  it("uses the plant data it is given (the stored snapshot), not today's", () => {
    const r = record(demo("change-2"));
    const stronger: Equipment[] = plant.map((e) =>
      e.tag === "E-102" ? { ...e, design: { ...e.design, designPressure: { value: 5, unit: "barg", source: "DATASHEET" } } } : e,
    );
    const out = replay(r, stronger);
    expect(out.reproduced).toBe(false);
    expect(out.differences).toContain("plant data: snapshot hash does not match the recorded hash");
  });
});

describe("approvalState", () => {
  const approved = { ...record(demo("change-2"), { transition: { from: "1", to: "2" } }), at: "2026-12-03T11:00:00.000Z" };
  const later = { ...record(demo("change-1"), { surface: "panel-save" }), at: "2026-12-03T12:00:00.000Z" };

  it("is none before any approval", () => {
    expect(approvalState([later], changeHash(demo("change-1")), hashOf(plant)).approved).toBeUndefined();
  });

  it("is current when the approved change is still the change on the item", () => {
    const s = approvalState([approved], changeHash(demo("change-2")), hashOf(plant));
    expect(s.approved?.at).toBe(approved.at);
    expect(s.changeEdited).toBe(false);
    expect(s.plantChanged).toBe(false);
  });

  it("flags a change edited after approval, newest first or not", () => {
    for (const list of [[later, approved], [approved, later]]) {
      const s = approvalState(list, changeHash(demo("change-1")), hashOf(plant));
      expect(s.approved?.at).toBe(approved.at);
      expect(s.changeEdited).toBe(true);
    }
  });

  it("compares by the stored input, not the stored hash (records hashed by an older rule)", () => {
    const old = { ...approved, changeHash: hashOf(approved.change) };
    expect(approvalState([old], changeHash(demo("change-2")), hashOf(plant)).changeEdited).toBe(false);
  });

  it("flags plant data that changed since approval", () => {
    const s = approvalState([approved], changeHash(demo("change-2")), "other-plant-hash");
    expect(s.plantChanged).toBe(true);
  });

  it("ignores refused validator runs and other surfaces when finding the approval", () => {
    const refused = { ...record(demo("change-1"), { transition: { from: "1", to: "2" } }), at: "2026-12-03T13:00:00.000Z" };
    const s = approvalState([refused, later, approved], changeHash(demo("change-1")), hashOf(plant));
    expect(s.approved?.at).toBe(approved.at);
  });
});

describe("viewRecordId", () => {
  it("is the same for the same version seen after the same history, so concurrent views collide", () => {
    const h = hashOf(demo("change-1"));
    expect(viewRecordId("MOC-13", h, undefined)).toBe(viewRecordId("MOC-13", h, undefined));
    expect(viewRecordId("MOC-13", h, "MOC-13:a")).not.toBe(viewRecordId("MOC-13", h, "MOC-13:b"));
    expect(viewRecordId("MOC-13", h, undefined)).toMatch(/^MOC-13:view:/);
  });
});

describe("needsViewRecord", () => {
  it("records the first check of a change and any version not seen before", () => {
    const r = record(demo("change-1"));
    expect(needsViewRecord([], changeHash(demo("change-1")))).toBe(true);
    expect(needsViewRecord([r], changeHash(demo("change-1")))).toBe(false);
    expect(needsViewRecord([r], changeHash(demo("change-2")))).toBe(true);
  });

  it("records nothing for an item with no change and no history", () => {
    expect(needsViewRecord([], hashOf(null))).toBe(false);
  });
});

describe("approvalNotice", () => {
  const approved = { ...record(demo("change-2"), { transition: { from: "1", to: "2" } }), at: "2026-12-03T11:00:00.000Z" };
  const now = checkRaw("MOC-13", demo("change-1"), plant);

  it("says nothing when there is no approval, or the approved change is unchanged", () => {
    expect(approvalNotice({ changeEdited: false, plantChanged: false }, now)).toBeUndefined();
    expect(approvalNotice({ approved, changeEdited: false, plantChanged: false }, now)).toBeUndefined();
  });

  it("says loudly that an approved change was edited, and what it checks as now", () => {
    const n = approvalNotice({ approved, changeEdited: true, plantChanged: false }, now)!;
    expect(n.appearance).toBe("error");
    expect(n.title).toBe("Edited after approval");
    expect(n.text).toContain("2026-12-03 11:00 UTC");
    expect(n.text).toContain("now checks as BLOCK");
    expect(n.text).toContain("no longer matches");
    expect(n.text).toContain("Reopen it and approve it again");
  });

  it("warns when the plant data changed since approval", () => {
    const n = approvalNotice({ approved, changeEdited: false, plantChanged: true }, checkRaw("MOC-13", demo("change-2"), plant))!;
    expect(n.appearance).toBe("warning");
    expect(n.text).toContain("plant data");
  });
});

describe("describeChange", () => {
  it("lists the new values under the form's labels, in plain units", () => {
    expect(describeChange(demo("change-4"))).toBe("P-101 permanent: Impeller diameter 260 mm, Vendor shutoff head 100 m (vendor)");
    expect(describeChange({ ...demo("change-5") })).toBe("E-101 temporary until 2026-12-01: Description \"temporary hose bypass around E-101\"");
    expect(describeChange(null)).toBe("no change recorded");
  });

  it("names the closed-in answer and falls back to the key for a field it does not know", () => {
    expect(describeChange({ assetTag: "L-101", newSpec: { canBeBlockedIn: true, oddField: { value: 1, unit: "m" } } })).toBe(
      "L-101 permanent: Can be closed in at both ends yes, oddField 1 m",
    );
  });

  it("does not take a label from Object's prototype", () => {
    expect(describeChange({ assetTag: "P-101", newSpec: { toString: { value: 1, unit: "m" }, constructor: { value: 2, unit: "m" } } })).toBe(
      "P-101 permanent: toString 1 m, constructor 2 m",
    );
  });
});

describe("replay uses the gate's check", () => {
  // Written over REST: the gate refuses this pair (highest temperature below the closed-in one),
  // where the engine alone reads it as no warming and gives NEEDS_MOC, allowed.
  const stored = { assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true, maxTemperature: { value: 20, unit: "degC" } } };
  const at = new Date("2026-12-03T10:00:00Z");

  it("a gate refusal for an out-of-order temperature replays as the same refusal", () => {
    const assessment = assessRaw("MOC-30", stored, plant, at);
    expect(assessment.status).toBe("NEEDS_DATA");
    expect(checkRaw("MOC-30", stored, plant, at).status).not.toBe("NEEDS_DATA");
    const rec = buildRecord({ issueKey: "MOC-30", surface: "validator", actor: { accountId: "acc-1" }, raw: stored, plant, assessment });
    const r = replay(rec, plant, at);
    expect(r.differences).toEqual([]);
    expect(r.reproduced).toBe(true);
    expect(r.replayed.status).toBe("NEEDS_DATA");
  });
});
