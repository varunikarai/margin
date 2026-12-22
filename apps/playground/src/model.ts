/**
 * The playground's state and the change it describes. Pure: no DOM, so all of
 * it is unit tested.
 *
 * The verdict comes from `checkRaw`, the function the Jira panel, the Approve
 * validator and replay call: the change JSON is parsed by the app's own
 * parseChange, run through the engine's evaluate(), and worded by the app's
 * assess() and mathsOf(). With a change already approved, the joint check is
 * the app's own withApproved(), as on Approve. Nothing here decides anything.
 */

import { type Equipment, type Measured, units } from "@margin/engine";
import plantFile from "../../../demo-plant/plant.json" with { type: "json" };
import { DEMO_CHANGES } from "../../forge/backend/core/demo.ts";
import { checkRaw } from "../../forge/backend/core/run.ts";
import { withApproved } from "../../forge/backend/core/together.ts";
import { type Assessment, inputProblem } from "../../forge/backend/core/verdict.ts";

export type { Assessment };
export { DEMO_CHANGES };

export const PLANT: Equipment[] = (plantFile as unknown as { items: Equipment[] }).items;

export type Mode = "demo" | "pump" | "setpoint" | "line";
export const MODES: readonly Mode[] = ["demo", "pump", "setpoint", "line"];

/** One number the person can change, as the panel form names it. */
export interface Field {
  /** Engine field in newSpec, e.g. "impellerDiameter". */
  field: string;
  label: string;
  unit: string;
  /** Where a value typed here comes from, as the panel records it. */
  source: Measured["source"];
  min: number;
  max: number;
  step: number;
  /** Shown as a slider as well as a number box. */
  slider: boolean;
}

/** An edit: which item, the numbers (null = blank, not set) and the yes/no fields. */
export interface Edit {
  tag: string;
  values: Record<string, number | null>;
  flags: Record<string, boolean>;
}

export interface State {
  mode: Mode;
  demo: string;
  pump: Edit;
  setpoint: Edit;
  line: Edit;
  /** The slot of a seeded change that is already approved and in force, or null: the joint check (B7) counts it. */
  approved: string | null;
}

const item = (tag: string): Equipment | undefined => PLANT.find((e) => e.tag === tag);

/** A design value on record, in `unit`, or null when the register has none. */
export function recorded(tag: string, field: string, unit: string): number | null {
  const m = item(tag)?.design[field];
  if (typeof m !== "object" || m === null || typeof m.value !== "number") return null;
  if (m.unit === unit) return m.value;
  try {
    return Number(units.to(units.q(m.value, m.unit), unit).toPrecision(10));
  } catch {
    return null;
  }
}

/** A yes/no value on record (canBeBlockedIn), false when the register has none. */
export function recordedFlag(tag: string, field: string): boolean {
  return (item(tag)?.design as Record<string, unknown> | undefined)?.[field] === true;
}

// ---------------------------------------------------------------- pumps

export const PUMPS = PLANT.filter((e) => e.kind === "pump" && e.design["impellerDiameter"]).map((e) => e.tag);

/** The impeller slider runs from 80% of the fitted impeller to the casing maximum on record. */
export function pumpFields(tag: string): Field[] {
  const d0 = recorded(tag, "impellerDiameter", "mm") ?? 250;
  const dMax = recorded(tag, "impellerDiameterMaxForCasing", "mm") ?? Math.round(d0 * 1.2);
  const n0 = recorded(tag, "speed", "rpm") ?? 2950;
  const h0 = recorded(tag, "shutoffHead", "m") ?? 100;
  return [
    { field: "impellerDiameter", label: "Impeller diameter", unit: "mm", source: "USER", min: Math.floor(d0 * 0.8), max: dMax, step: 0.5, slider: true },
    { field: "speed", label: "Speed", unit: "rpm", source: "USER", min: Math.round(n0 * 0.8), max: Math.round(n0 * 1.2), step: 10, slider: true },
    { field: "shutoffHead", label: "Vendor shutoff head", unit: "m", source: "VENDOR", min: Math.floor(h0 * 0.5), max: Math.ceil(h0 * 1.5), step: 0.5, slider: true },
  ];
}

/** The vendor curve is attached only when the person says so; until then C2 estimates the head. */
export const VENDOR_CURVE = "vendorCurve";

export function pumpDefaults(tag: string): Edit {
  const values: Record<string, number | null> = {};
  for (const f of pumpFields(tag)) values[f.field] = recorded(tag, f.field, f.unit);
  return { tag, values, flags: { [VENDOR_CURVE]: false } };
}

export function pumpChange(e: Edit): Record<string, unknown> {
  const newSpec: Record<string, unknown> = {};
  const d = e.values["impellerDiameter"];
  // The impeller is always sent: it is what the change is about, and 240 mm on a 240 mm pump is
  // the like-for-like case (C1 PASS), not an empty change.
  if (d !== null && d !== undefined) newSpec["impellerDiameter"] = { value: d, unit: "mm", source: "USER" };
  const n = e.values["speed"];
  if (n !== null && n !== undefined && n !== recorded(e.tag, "speed", "rpm")) newSpec["speed"] = { value: n, unit: "rpm", source: "USER" };
  const h = e.values["shutoffHead"];
  if (e.flags[VENDOR_CURVE] && h !== null && h !== undefined) {
    newSpec["shutoffHead"] = { value: h, unit: "m", source: "VENDOR", ref: `vendor curve, ${d ?? "?"} mm impeller` };
  }
  return { assetTag: e.tag, type: "permanent", newSpec };
}

// ---------------------------------------------------------------- setpoints

/** C3's five layers that sit on the protected item, lowest first (the PSV's set pressure is its own item). */
const LAYERS: { field: string; label: string }[] = [
  { field: "operatingPressureMax", label: "Max operating pressure" },
  { field: "alarmHigh", label: "High-pressure alarm (PAH)" },
  { field: "tripHighHigh", label: "High-high trip (PAHH)" },
  { field: "designPressure", label: "Design pressure" },
];

/** Vessels with at least an operating limit and an alarm on record: the items whose layers C3 orders. */
export const SETPOINT_ITEMS = PLANT.filter((e) => e.kind === "vessel" && e.design["operatingPressureMax"] && e.design["alarmHigh"]).map(
  (e) => e.tag,
);

export function setpointFields(tag: string): Field[] {
  const dp = recorded(tag, "designPressure", "barg") ?? 10;
  const max = Math.ceil(dp * 1.5);
  return LAYERS.map((l) => ({ ...l, unit: "barg", source: "USER" as const, min: 0, max, step: 0.1, slider: true }));
}

export function setpointDefaults(tag: string): Edit {
  const values: Record<string, number | null> = {};
  for (const f of setpointFields(tag)) values[f.field] = recorded(tag, f.field, f.unit);
  return { tag, values, flags: {} };
}

/** A setpoint change sends only the layers that differ from the record, as the panel form does. */
export function setpointChange(e: Edit): Record<string, unknown> {
  const newSpec: Record<string, unknown> = {};
  for (const f of setpointFields(e.tag)) {
    const v = e.values[f.field];
    if (v === null || v === undefined || v === recorded(e.tag, f.field, f.unit)) continue;
    newSpec[f.field] = { value: v, unit: f.unit, source: "USER" };
  }
  return { assetTag: e.tag, type: "permanent", newSpec };
}

// ---------------------------------------------------------------- lines

export const BLOCKABLE = "canBeBlockedIn";

/** Lines with what C6 needs on record: a closed-in temperature to warm from. */
export const LINES = PLANT.filter((e) => e.kind === "line" && e.design["blockedInTemperature"]).map((e) => e.tag);

export function lineFields(tag: string): Field[] {
  const t0 = recorded(tag, "blockedInTemperature", "degC") ?? 20;
  const p0 = recorded(tag, "blockedInPressure", "barg") ?? 3;
  return [
    // The highest temperature includes the closed-in one, so the slider starts there: below it C6
    // would read no warming, which the panel refuses (temperatureOrderError).
    { field: "maxTemperature", label: "Highest liquid temperature", unit: "degC", source: "USER", min: t0, max: t0 + 40, step: 0.5, slider: true },
    { field: "blockedInPressure", label: "Pressure when closed in", unit: "barg", source: "USER", min: 0, max: Math.max(10, Math.ceil(p0 * 3)), step: 0.1, slider: true },
  ];
}

export function lineDefaults(tag: string): Edit {
  const values: Record<string, number | null> = {};
  for (const f of lineFields(tag)) values[f.field] = recorded(tag, f.field, f.unit);
  return { tag, values, flags: { [BLOCKABLE]: true } };
}

export function lineChange(e: Edit): Record<string, unknown> {
  const newSpec: Record<string, unknown> = { [BLOCKABLE]: e.flags[BLOCKABLE] === true };
  for (const f of lineFields(e.tag)) {
    const v = e.values[f.field];
    if (v === null || v === undefined || v === recorded(e.tag, f.field, f.unit)) continue;
    newSpec[f.field] = { value: v, unit: f.unit, source: "USER" };
  }
  return { assetTag: e.tag, type: "permanent", newSpec };
}

// ---------------------------------------------------------------- state

export function initialState(): State {
  return {
    mode: "demo",
    demo: DEMO_CHANGES[0]!.slot,
    pump: { ...pumpDefaults("P-101"), values: { ...pumpDefaults("P-101").values, impellerDiameter: 260 } },
    setpoint: { ...setpointDefaults("V-201"), values: { ...setpointDefaults("V-201").values, tripHighHigh: 13.6 } },
    line: lineDefaults("L-101"),
    approved: null,
  };
}

export const demoFor = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot) ?? DEMO_CHANGES[0]!;

/** The change JSON the state describes: what the Jira work item would store as `margin.change`. */
export function changeOf(s: State): Record<string, unknown> {
  switch (s.mode) {
    case "demo":
      return demoFor(s.demo).change;
    case "pump":
      return pumpChange(s.pump);
    case "setpoint":
      return setpointChange(s.setpoint);
    case "line":
      return lineChange(s.line);
  }
}

/** The fields the editor for a mode offers, for its current item. */
export function fieldsOf(mode: Exclude<Mode, "demo">, tag: string): Field[] {
  return mode === "pump" ? pumpFields(tag) : mode === "setpoint" ? setpointFields(tag) : lineFields(tag);
}

export function defaultsOf(mode: Exclude<Mode, "demo">, tag: string): Edit {
  return mode === "pump" ? pumpDefaults(tag) : mode === "setpoint" ? setpointDefaults(tag) : lineDefaults(tag);
}

export function itemsOf(mode: Exclude<Mode, "demo">): string[] {
  return mode === "pump" ? PUMPS : mode === "setpoint" ? SETPOINT_ITEMS : LINES;
}

export const changeId = (s: State) => (s.mode === "demo" ? demoFor(s.demo).slot : "This change");

/** The seeded changes that can be put in force first: the two on P-101 that Approve lets through and that change a pressure. */
export const APPROVABLE: { slot: string; name: string }[] = [
  { slot: "change-4", name: "the 260 mm impeller on its vendor curve" },
  { slot: "change-8", name: "the suction rise to 1.9 barg" },
];

/** The approved change that applies to the state: none in the setpoint and line modes, and never the change itself. */
export function approvedFor(s: State): { slot: string; name: string } | undefined {
  if (s.mode !== "demo" && s.mode !== "pump") return undefined;
  if (s.mode === "demo" && s.demo === s.approved) return undefined;
  return APPROVABLE.find((a) => a.slot === s.approved);
}

/**
 * The app's temperatureOrderError (proposal.ts) for this page's one case: a
 * highest temperature typed below the one on record for closing the line in.
 * That file needs Node, so the rule is repeated here; a test holds it to the
 * app's own answer.
 */
function lineOrderProblem(s: State): string | null {
  const t1 = s.mode === "line" ? s.line.values["maxTemperature"] : null;
  const t0 = recorded(s.line.tag, "blockedInTemperature", "degC");
  if (t1 === null || t1 === undefined || t0 === null || t1 >= t0) return null;
  return (
    `${s.line.tag}: highest liquid temperature ${t1} °C is below the temperature it is closed in at (${t0} °C on record). ` +
    "The highest temperature includes that one, so the check would read no warming. " +
    "Correct the value, or the closed-in temperature in the register"
  );
}

/**
 * Run the app's own check path on the state. Bad input is a NEEDS_DATA answer,
 * as in Jira. An approved change is counted as Approve counts it.
 */
export function run(s: State, now: Date = new Date()): Assessment {
  const order = lineOrderProblem(s);
  if (order) return inputProblem(changeId(s), s.line.tag, order, now);
  const alone = checkRaw(changeId(s), changeOf(s), PLANT, now);
  const approved = approvedFor(s);
  if (!approved) return alone;
  return withApproved(alone, changeOf(s), [{ id: approved.name, change: demoFor(approved.slot).change }], PLANT).assessment;
}

/** Numbers far past any plant value overflow the arithmetic; the engine refuses this bound as it does them. */
export const bounded = (v: number): number => Math.max(-1e9, Math.min(1e9, v));

// ---------------------------------------------------------------- URL

/** The state as a URL fragment, so a verdict can be linked to: "#pump=P-101&impellerDiameter=260". */
export function toHash(s: State): string {
  const first = approvedFor(s);
  if (s.mode === "demo") return `#demo=${encodeURIComponent(s.demo)}${first ? `&approved=${first.slot}` : ""}`;
  const e = s[s.mode];
  const p = new URLSearchParams();
  p.set(s.mode, e.tag);
  for (const [k, v] of Object.entries(e.values)) if (v !== null) p.set(k, String(v));
  for (const [k, v] of Object.entries(e.flags)) p.set(k, v ? "1" : "0");
  if (first) p.set("approved", first.slot);
  return `#${p.toString()}`;
}

/** The state a fragment names, on top of `base`. Anything it cannot read is left as in `base`. */
export function fromHash(hash: string, base: State = initialState()): State {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const demo = p.get("demo");
  const approved = APPROVABLE.find((a) => a.slot === p.get("approved"))?.slot ?? null;
  if (demo !== null) return DEMO_CHANGES.some((d) => d.slot === demo) ? { ...base, mode: "demo", demo, approved } : base;
  for (const mode of ["pump", "setpoint", "line"] as const) {
    const tag = p.get(mode);
    if (tag === null || !itemsOf(mode).includes(tag)) continue;
    const e = defaultsOf(mode, tag);
    for (const f of fieldsOf(mode, tag)) {
      const raw = p.get(f.field);
      if (raw === null) continue;
      const v = raw.trim() === "" ? NaN : Number(raw);
      if (Number.isFinite(v)) e.values[f.field] = bounded(v);
    }
    for (const k of Object.keys(e.flags)) {
      const raw = p.get(k);
      if (raw === "1" || raw === "0") e.flags[k] = raw === "1";
    }
    return { ...base, mode, approved, [mode]: e };
  }
  return base;
}
