/**
 * C5: relief basis.
 *
 * After a pump change, can a downstream item now be overpressured by a
 * scenario its relief device was never designed for? Protection by design
 * (shutoff below design pressure) is the usual reason "blocked outlet" is left
 * out of a relief basis. When the change pushes the shutoff pressure to or
 * above the design pressure, that protection is gone and the relief basis must
 * cover "blocked outlet: <pump>" with enough capacity.
 *
 * C5 takes p_max from C2 (same inputs, same arithmetic). It never sizes a
 * relief valve and never claims what happens to the equipment: it says the
 * relief basis no longer covers a credible scenario.
 * Derivation and cases: docs/ENGINEERING-BASIS.md#c5.
 */

import {
  type Change,
  type Check,
  type CheckResult,
  type EngineConfig,
  type Equipment,
  type Measured,
  type Status,
  type TextInput,
  STATUS_SEVERITY,
} from "../contracts.ts";
import { C2 } from "./c2-shutoff.ts";
import { type ItemResult, atOrAbove, blockedOutletRelief, toQ } from "./relief.ts";
import { fmt, q } from "../units.ts";

export { coversBlockedOutlet } from "./relief.ts";

export const C5_ID = "C5";
export const C5_VERSION = "C5-1.0.1";
export const C5_FORMULA =
  "p_max ≥ P_design  ⇒  relief basis must list 'blocked outlet: <pump>'  ∧  Q_pump(relieving) ≤ Q_rated(PSV);  P_set ≤ P_design";

const CITATIONS = [
  "API Standard 521, pressure-relieving and depressuring systems (blocked outlet scenario)",
  "ASME BPVC overpressure protection: set pressure not above design pressure (single valve)",
];

export const C5: Check = {
  id: C5_ID,
  version: C5_VERSION,
  title: "Relief basis still covers the credible scenarios",

  appliesTo(change, plant) {
    return C2.appliesTo(change, plant);
  },

  run(change: Change, plant: Equipment[], config: EngineConfig): CheckResult {
    const pump = plant.find((e) => e.tag === change.assetTag)!;
    const c2 = C2.run(change, plant, config);
    const pOut = c2.outputs["shutoffDischargePressure"];
    const inputs: Record<string, Measured> = {};
    const textInputs: Record<string, TextInput> = {};
    const base = (status: Status, arithmetic: string[], notes: string[], extra: Partial<CheckResult> = {}): CheckResult => ({
      checkId: C5_ID,
      status,
      inputs,
      textInputs,
      outputs: pOut ? { shutoffDischargePressure: pOut } : {},
      formula: C5_FORMULA,
      formulaVersion: C5_VERSION,
      arithmetic,
      estimate: c2.estimate,
      citations: CITATIONS,
      notes,
      ...extra,
    });

    if (!pOut) {
      return base("NEEDS_DATA", [`${pump.tag}: no shutoff pressure from C2, so the relief basis cannot be checked.`], [
        "Complete the data C2 asks for, then re-run.",
      ]);
    }
    const pMax = q(pOut.value, pOut.unit);
    const est = c2.estimate ? " (estimate)" : "";

    const items: ItemResult[] = [];
    const downstream = pump.downstream ?? [];
    if (downstream.length === 0) {
      return base("NEEDS_DATA", [`${pump.tag} has no downstream equipment on record.`], [
        `Add the equipment downstream of ${pump.tag}, its design pressure and relief basis, then re-run.`,
      ]);
    }

    for (const tag of downstream) {
      const eq = plant.find((e) => e.tag === tag);
      const design = eq?.design["designPressure"];
      if (!eq || !design) {
        items.push({ status: "NEEDS_DATA", line: `${tag}: no design pressure on record.`, note: `Add the design pressure of ${tag}.` });
        continue;
      }
      inputs[`${tag}.designPressure`] = design;
      const pd = toQ(design);
      if (!atOrAbove(pMax, pd)) {
        items.push({
          status: "PASS",
          line: `${tag}: p_max ${fmt(pMax, "barg")}${est} < design ${fmt(pd, "barg")} → blocked outlet is not credible, protection by design holds.`,
        });
        continue;
      }
      const head = `${tag}: p_max ${fmt(pMax, "barg")}${est} ≥ design ${fmt(pd, "barg")} → blocked outlet from ${pump.tag} is now a credible scenario.`;
      items.push(blockedOutletRelief({ change, plant, pump, eq, designPressure: pd, head }, inputs, textInputs));
    }

    let worst: ItemResult = items[0]!;
    for (const it of items) if (STATUS_SEVERITY[it.status] > STATUS_SEVERITY[worst.status]) worst = it;
    const notes = items.map((i) => i.note).filter((n): n is string => n !== undefined);
    if (c2.estimate && worst.status !== "PASS") notes.push("p_max is an estimate (see C2). Confirm it with the vendor curve.");
    return base(worst.status, items.map((i) => i.line), notes, worst.limitHit ? { limitHit: worst.limitHit } : {});
  },
};
