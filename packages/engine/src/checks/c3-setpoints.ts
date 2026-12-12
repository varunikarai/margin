/**
 * C3: setpoint ordering.
 *
 * After a change to an operating limit, alarm, trip, relief set pressure or
 * design pressure, the protection layers on the item must still act in order
 * as pressure rises:
 *
 *   operatingPressureMax < alarmHigh < tripHighHigh < setPressure ≤ designPressure
 *
 * Every pair of values on record is compared, not only neighbours. A layer
 * with no value on record is taken as absent (and noted); the design pressure,
 * and the set pressure of a PSV the relief basis names, are required.
 * Derivation and cases: docs/ENGINEERING-BASIS.md#c3.
 */

import type { Change, Check, CheckResult, Equipment, Measured, Status } from "../contracts.ts";
import { EngineInputError, STATUS_SEVERITY } from "../contracts.ts";
import { type Quantity, DIM, UnitError, fmt, q, sameDim } from "../units.ts";

export const C3_ID = "C3";
export const C3_VERSION = "C3-1.3.0";
export const C3_FORMULA = "operatingPressureMax < alarmHigh < tripHighHigh < setPressure ≤ designPressure";

/** Manufacturer guidance for spring-loaded valves: operating at most ~90% of set (gauge). A note only. */
export const C3_SIMMER_FRACTION = 0.9;

const REL_TOL = 1e-9;

const CITATIONS = [
  "docs/ENGINEERING-BASIS.md#c3 (layer order)",
  "Relief valve manufacturers' guidance: normal operating pressure at or below about 90% of set pressure (spring-loaded valves)",
];

/** The five values, lowest first, with how each is named in the arithmetic. */
export const LAYERS = [
  { key: "operatingPressureMax", label: "operating max" },
  { key: "alarmHigh", label: "alarm (PAH)" },
  { key: "tripHighHigh", label: "trip (PAHH)" },
  { key: "setPressure", label: "relief set" },
  { key: "designPressure", label: "design" },
] as const;

type LayerKey = (typeof LAYERS)[number]["key"];
const LAYER_KEYS: ReadonlySet<string> = new Set(LAYERS.map((l) => l.key));
const ITEM_KINDS: ReadonlySet<string> = new Set(["vessel", "exchanger", "line"]);

function isMeasured(v: unknown): v is Measured {
  return typeof v === "object" && v !== null && typeof (v as Measured).value === "number" && typeof (v as Measured).unit === "string";
}

/** The values the change proposes for its asset, from newSpec and proposedSetpoints. */
function proposed(change: Change): Partial<Record<LayerKey, Measured>> {
  const out: Partial<Record<LayerKey, Measured>> = {};
  for (const src of [change.newSpec, change.proposedSetpoints ?? {}]) {
    for (const [k, v] of Object.entries(src)) {
      if (!LAYER_KEYS.has(k)) continue;
      if (!isMeasured(v)) throw new EngineInputError(`${change.assetTag}: ${k} must be a pressure with a unit`);
      out[k as LayerKey] = v;
    }
  }
  return out;
}

function pressure(tag: string, key: string, m: Measured): Quantity {
  let x: Quantity;
  try {
    x = q(m.value, m.unit);
  } catch (err) {
    if (err instanceof UnitError) throw new EngineInputError(`${tag}: ${key}: ${err.message}`);
    throw err;
  }
  if (!sameDim(x.dim, DIM.pressure)) throw new EngineInputError(`${tag}: ${key} must be a pressure, got ${m.unit}`);
  if (x.si < 0) throw new EngineInputError(`${tag}: ${key} of ${m.value} ${m.unit} is below absolute zero pressure`);
  return x;
}

interface ItemOutcome {
  status: Status;
  arithmetic: string[];
  notes: string[];
  inputs: Record<string, Measured>;
}

function checkItem(item: Equipment, plant: Equipment[], change: Change, prop: Partial<Record<LayerKey, Measured>>): ItemOutcome {
  const psvTag = item.reliefBasis?.psvTag;
  const psv = psvTag ? plant.find((e) => e.tag === psvTag) : undefined;
  const values: Partial<Record<LayerKey, { m: Measured; from: string }>> = {};
  for (const { key } of LAYERS) {
    const owner = key === "setPressure" ? psv : item;
    const onRecord = owner?.design[key];
    const changed = owner && owner.tag === change.assetTag ? prop[key] : undefined;
    const m = changed ?? onRecord;
    if (m) values[key] = { m, from: `${owner!.tag}.${key}${changed ? " (proposed)" : ""}` };
  }
  const inputs: Record<string, Measured> = {};
  for (const v of Object.values(values)) inputs[v!.from.replace(" (proposed)", "")] = v!.m;

  // Every pair present is compared first: a broken order blocks even when
  // another value is missing (the same rule as C2: a known limit exceeded
  // blocks; only otherwise does missing data mean NEEDS_DATA).
  const present = LAYERS.filter((l) => values[l.key]).map((l) => ({ ...l, x: pressure(item.tag, l.key, values[l.key]!.m), m: values[l.key]!.m }));
  const shown = (l: (typeof present)[number]) => `${l.label} ${fmt(l.x, "barg", 3)}`;
  const arithmetic: string[] = [`${item.tag}: ${present.map(shown).join(" · ")}`];
  const broken: string[] = [];
  for (let i = 0; i < present.length; i++) {
    for (let j = i + 1; j < present.length; j++) {
      const lo = present[i]!;
      const hi = present[j]!;
      const allowEqual = lo.key === "setPressure" && hi.key === "designPressure";
      const scale = Math.max(Math.abs(lo.x.si), Math.abs(hi.x.si));
      const equal = Math.abs(lo.x.si - hi.x.si) <= REL_TOL * scale;
      const ok = allowEqual ? lo.x.si < hi.x.si || equal : lo.x.si < hi.x.si && !equal;
      if (!ok) broken.push(`${shown(lo)} ${allowEqual ? ">" : "≥"} ${shown(hi)}`);
    }
  }

  if (!broken.length && !values.designPressure) {
    return { status: "NEEDS_DATA", arithmetic: [`${item.tag}: no design pressure on record, so the order cannot be confirmed.`], notes: [`Add ${item.tag} design pressure and re-run.`], inputs };
  }
  if (!broken.length && psvTag && !values.setPressure) {
    return {
      status: "NEEDS_DATA",
      arithmetic: [`${item.tag}: relief basis names ${psvTag}, but ${psv ? "it has no set pressure on record" : "it is not in the plant model"}.`],
      notes: [`Add ${psvTag} set pressure (PSV datasheet) and re-run.`],
      inputs,
    };
  }
  const notes: string[] = [];
  const absent = LAYERS.filter((l) => !values[l.key] && !(l.key === "setPressure" && !psvTag)).map((l) => l.label);
  if (!psvTag) notes.push(`${item.tag} has no relief device on record, so no set pressure is compared.`);
  if (absent.length) notes.push(`${item.tag}: not on record, taken as absent: ${absent.join(", ")}. If the item has one, add it.`);

  const op = present.find((l) => l.key === "operatingPressureMax");
  const set = present.find((l) => l.key === "setPressure");
  if (op && set) {
    const opG = op.x.si - 101_325;
    const setG = set.x.si - 101_325;
    if (setG > 0 && opG > C3_SIMMER_FRACTION * setG) {
      notes.push(`Operating max is ${((opG / setG) * 100).toFixed(1)}% of ${psvTag} set pressure (gauge), above the ~90% valve makers recommend for spring-loaded valves; check the valve's certified simmer and reseat data.`);
    }
  }

  if (broken.length) {
    for (const b of broken) arithmetic.push(`${b} → out of order.`);
    return { status: "BLOCK", arithmetic, notes: [`Restore the order operating < alarm < trip < relief set ≤ design before approving.`, ...notes], inputs };
  }
  arithmetic.push(`every pair in order → layers act in sequence.`);
  return { status: "PASS", arithmetic, notes, inputs };
}

/** The items a change on this asset is compared on; none for a transmitter or a pump, which protect nothing themselves. */
function protectedItems(asset: Equipment, plant: Equipment[]): Equipment[] {
  if (asset.kind === "psv") return plant.filter((e) => e.reliefBasis?.psvTag === asset.tag);
  return ITEM_KINDS.has(asset.kind) ? [asset] : [];
}

export const C3: Check = {
  id: C3_ID,
  version: C3_VERSION,
  title: "Setpoint ordering",

  appliesTo(change: Change, plant: Equipment[]) {
    const keys = [...Object.keys(change.newSpec), ...Object.keys(change.proposedSetpoints ?? {})];
    return keys.some((k) => LAYER_KEYS.has(k)) && plant.some((e) => e.tag === change.assetTag);
  },

  run(change: Change, plant: Equipment[]): CheckResult {
    const prop = proposed(change);
    const asset = plant.find((e) => e.tag === change.assetTag);
    if (!asset) throw new EngineInputError(`Unknown equipment ${change.assetTag}`);
    const items = protectedItems(asset, plant);
    const base = (status: Status, arithmetic: string[], notes: string[], inputs: Record<string, Measured> = {}): CheckResult => ({
      checkId: C3_ID,
      status,
      inputs,
      outputs: {},
      formula: C3_FORMULA,
      formulaVersion: C3_VERSION,
      arithmetic,
      estimate: false,
      citations: CITATIONS,
      notes,
    });
    // C3-1.3.0: an alarm, trip or pressure limit written on a transmitter or a
    // pump is compared with nothing, so it cannot pass. The plant model does not
    // say which item a transmitter measures, so C3 asks for it there.
    if (asset.kind !== "psv" && items.length === 0) {
      const given = Object.keys(prop);
      for (const k of given) pressure(asset.tag, k, prop[k as LayerKey]!);
      return base(
        "NEEDS_DATA",
        [`${asset.tag} is a ${asset.kind}: ${given.join(", ")} not compared with any other layer → cannot confirm the order with ${given.length === 1 ? "it" : "them"}.`],
        [`Propose ${given.join(", ")} on the item ${asset.tag} protects (the vessel, exchanger or line; a set pressure on its relief valve) and re-run.`],
      );
    }
    if (items.length === 0) {
      return base("NEEDS_DATA", [`${change.assetTag}: no item's relief basis names this valve, so there is nothing to order its set pressure against.`], [`Record which item ${change.assetTag} protects (reliefBasis.psvTag) and re-run.`]);
    }
    const outcomes = items.map((it) => checkItem(it, plant, change, prop));
    const misplaced = Object.keys(prop).filter((k) => (asset.kind === "psv") !== (k === "setPressure"));
    // A value proposed on the wrong item is never compared, so it cannot pass:
    // without this, a 30 barg set pressure written on a 14 barg vessel went
    // through as PASS on the values on record (C3-1.1.0).
    const where = asset.kind === "psv" ? "the protected item" : "its relief valve";
    const wrongPlace = misplaced.length
      ? [`Not checked: ${misplaced.join(", ")} ${misplaced.length === 1 ? "belongs" : "belong"} on ${where}, not on ${change.assetTag}. Propose it there and re-run.`]
      : [];
    const worst = outcomes.reduce<Status>((w, o) => (STATUS_SEVERITY[o.status] > STATUS_SEVERITY[w] ? o.status : w), "PASS");
    const status: Status = misplaced.length && STATUS_SEVERITY[worst] < STATUS_SEVERITY.NEEDS_DATA ? "NEEDS_DATA" : worst;
    return base(
      status,
      [
        ...outcomes.flatMap((o) => o.arithmetic),
        ...(misplaced.length ? [`${change.assetTag}: proposed ${misplaced.join(", ")} not compared (it belongs on ${where}) → cannot confirm the order with it.`] : []),
      ],
      [...wrongPlace, ...new Set(outcomes.flatMap((o) => o.notes))],
      Object.assign({}, ...outcomes.map((o) => o.inputs)),
    );
  },
};
