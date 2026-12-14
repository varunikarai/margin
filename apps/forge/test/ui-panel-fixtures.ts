/**
 * Panel data for the Custom UI panel tests, built the way getPanel builds it
 * (backend/resolvers.ts: assessment, plantMapOrNull, nextStep) on the real engine and the
 * demo plant, so no number in a test is typed by hand.
 */
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMapOrNull } from "../backend/core/plantMap.ts";
import { equipmentOptions } from "../backend/core/proposal.ts";
import { checkRaw } from "../backend/core/run.ts";
import { withApproved } from "../backend/core/together.ts";
import { nextStep } from "../backend/core/verdict.ts";
import type { HistoryRow, PanelData } from "../ui/src/types";

const plant = loadPlant();
const NOW = new Date("2026-12-12T09:00:00Z");
export const demo = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.change as { assetTag: string };

function panelOf(key: string, raw: { assetTag: string }, approved: { id: string; change: unknown }[] = []): PanelData {
  const a = withApproved(checkRaw(key, raw, plant, NOW), raw, approved, plant).assessment;
  const history: HistoryRow[] = [
    {
      id: `${key}-1`,
      at: "2026-12-12T09:00:00.000Z",
      surface: "panel-save",
      status: a.status,
      allowed: a.allowed,
      headline: a.headline,
      change: `${raw.assetTag} change`,
      changeHash: `hash-${key}`,
      plantHash: "plant-1",
      engineVersion: a.engineVersion,
      formulas: "",
      limits: a.limits,
      checks: a.checks.map((c) => ({ checkId: c.checkId, status: c.status, estimate: c.estimate, arithmetic: c.arithmetic })),
    },
  ];
  return {
    equipment: equipmentOptions(plant) as PanelData["equipment"],
    proposal: { assetTag: raw.assetTag, changeType: "permanent" },
    assessment: a as unknown as PanelData["assessment"],
    map: plantMapOrNull(a, plant) as PanelData["map"],
    next: nextStep(a),
    history,
  };
}

/** MOC-23: P-101 impeller 240 → 260 mm, BLOCK on C2 against E-101's design pressure. */
export const MOC23 = () => panelOf("MOC-23", demo("change-1"));
/** MOC-33: P-101 suction 1.5 → 1.9 barg, refused together with MOC-26 (the 260 mm impeller on its vendor curve), already approved. */
export const MOC33 = () => panelOf("MOC-33", demo("change-8"), [{ id: "MOC-26", change: demo("change-4") }]);
/** MOC-26: the 260 mm impeller on its vendor curve: under the C2 limit but within 10% of it, so C2 asks for the review too. */
export const MOC26 = () => panelOf("MOC-26", demo("change-4"));
/** The same impeller in P-102, far below E-102's limit: C2 passes, NEEDS_MOC from C1 alone (not a replacement in kind). */
export const C1_ONLY = () => panelOf("MOC-24", demo("change-2"));
/** A temporary change past its end date: C4 BLOCK, with C2's limit within (the same-spec impeller of change-3). */
export const EXPIRED = () => panelOf("MOC-41", { ...demo("change-3"), type: "temporary", expiry: "2026-11-01" } as unknown as { assetTag: string });
/** MOC-25: the same 240 mm impeller from a new supplier, PASS. */
export const PASS = () => panelOf("MOC-25", demo("change-3"));
/** An item not in the register: NEEDS_DATA with no map and no limits. */
export const NO_MAP = () => panelOf("MOC-40", { assetTag: "ZZ-9", type: "permanent", newSpec: {} } as unknown as { assetTag: string });
/** E-101's temporary hose bypass past its end: C4 BLOCK, no map, no limits. */
export const CLOCK = () => panelOf("MOC-27", demo("change-5"));
