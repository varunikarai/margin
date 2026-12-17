/**
 * The equipment register as CSV, and back. Pure: no Forge APIs.
 *
 * One row per value, so any field, its unit and where it came from fit the
 * same eight columns a spreadsheet or a maintenance system can export:
 *
 *   tag,kind,name,field,value,unit,source,ref
 *   P-101,pump,Feed pump P-101,shutoffHead,95,m,VENDOR,"vendor curve, 240 mm impeller"
 *   P-101,pump,,downstream,E-101,,,
 *   E-101,exchanger,Exchanger E-101,reliefBasis.psvTag,PSV-101,,,
 *   E-101,exchanger,,reliefBasis.scenarios,fire; tube rupture,,,
 *   L-101,line,,canBeBlockedIn,false,,,
 *
 * - A design value needs a number and a unit the engine knows; `source` is
 *   VENDOR, DATASHEET, ESTIMATE or USER (DATASHEET if blank). A field a check
 *   reads must be in a unit of the right kind (designPressure a pressure,
 *   shutoffHead a length), so a wrong unit is refused here, with its line,
 *   rather than breaking every check on that equipment later. So is a value
 *   it cannot physically take (see `floor` below).
 * - true / false (any case, as spreadsheets write it) with no unit is a yes/no
 *   fact (for example canBeBlockedIn); a field a check reads as a number
 *   cannot be a yes/no.
 * - `downstream` and `reliefBasis.scenarios` take a list separated by ";".
 * - A row with no field only declares the item, so it carries no value or unit.
 *
 * Reading fails closed: any bad row is reported with its line number and
 * nothing is imported, so a half-read register never reaches the checks.
 */

import type { DataSource, Equipment, EquipmentKind, Measured } from "@margin/engine";
import { magnitudeShift, units } from "@margin/engine";
import { hashOf } from "./history.ts";

export const REGISTER_COLUMNS = ["tag", "kind", "name", "field", "value", "unit", "source", "ref"] as const;
export const MAX_REGISTER_ROWS = 10_000;

const KINDS: ReadonlySet<string> = new Set<EquipmentKind>(["pump", "exchanger", "vessel", "psv", "transmitter", "line"]);
const SOURCES: ReadonlySet<string> = new Set<DataSource>(["VENDOR", "DATASHEET", "ESTIMATE", "USER"]);
const TAG = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const FIELD = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/**
 * `floor` is the least value a field can physically take, checked in SI after
 * the unit is read: a pressure below absolute zero, a temperature at or below
 * 0 K, or a negative length, density, speed or flow is refused with its line.
 * "positive" refuses zero too. Exports write 0 for a blank: P-101's shutoff
 * head imported as 0 m put the estimate for a 260 mm impeller at 1.50 barg and
 * allowed it, where 95 m blocks at 10.80, and a zero density or speed left every
 * check on the pump at NEEDS_DATA. A flow or a relief capacity may be zero.
 * The checks would otherwise compute with it: C5 reads a pump flow of
 * -250 m3/h at relieving pressure as within a 200 m3/h relief valve, where
 * +250 blocks.
 */
type Kind = { dim: units.Dim; name: string; example: string; floor?: "pressure" | "temperature" | "zero" | "positive" };
const PRESSURE: Kind = { dim: units.DIM.pressure, name: "pressure", example: "barg", floor: "pressure" };
const LENGTH: Kind = { dim: units.DIM.length, name: "length", example: "m", floor: "positive" };
const TEMPERATURE: Kind = { dim: units.DIM.temperature, name: "temperature", example: "degC", floor: "temperature" };
const FLOW: Kind = { dim: units.DIM.volumeFlow, name: "volume flow", example: "m3/h", floor: "zero" };

/**
 * The fields the six checks read, and the kind of quantity each must be.
 * Fields not listed are kept as given (a check that needs one will say so).
 */
export const FIELD_KINDS: Readonly<Record<string, Kind | "yes/no">> = {
  suctionPressureMax: PRESSURE,
  designPressure: PRESSURE,
  setPressure: PRESSURE,
  operatingPressureMax: PRESSURE,
  alarmHigh: PRESSURE,
  tripHighHigh: PRESSURE,
  blockedInPressure: PRESSURE,
  bulkModulus: { dim: units.DIM.pressure, name: "pressure", example: "MPa", floor: "positive" },
  shutoffHead: LENGTH,
  impellerDiameter: LENGTH,
  impellerDiameterMaxForCasing: LENGTH,
  densityMax: { dim: units.DIM.density, name: "density", example: "kg/m3", floor: "positive" },
  speed: { dim: units.DIM.frequency, name: "rotational speed", example: "rpm", floor: "positive" },
  ratedCapacity: FLOW,
  flowAtRelievingPressure: FLOW,
  blockedInTemperature: TEMPERATURE,
  maxTemperature: TEMPERATURE,
  thermalExpansionCoeff: { dim: units.DIM.perKelvin, name: "thermal expansion coefficient", example: "1/K" },
  compressibility: { dim: units.DIM.perPascal, name: "compressibility", example: "1/Pa", floor: "positive" },
  canBeBlockedIn: "yes/no",
};

/**
 * Fields a check reads only on one kind of item. The engine runs C2 and C5
 * only from a pump, C6 only on a line or an exchanger, and takes a set
 * pressure only from a relief valve, so a value of theirs on another kind is never checked: P-101
 * with its kind written "vessel" imported with all its pump data, and a 260 mm
 * impeller then passed on C1 alone (allowed) instead of C2's BLOCK.
 */
const ONLY_ON: Readonly<Record<string, { kinds: readonly EquipmentKind[]; check: string }>> = {
  impellerDiameter: { kinds: ["pump"], check: "C2" },
  impellerDiameterMaxForCasing: { kinds: ["pump"], check: "C2" },
  shutoffHead: { kinds: ["pump"], check: "C2" },
  speed: { kinds: ["pump"], check: "C2" },
  suctionPressureMax: { kinds: ["pump"], check: "C2" },
  densityMax: { kinds: ["pump"], check: "C2" },
  flowAtRelievingPressure: { kinds: ["pump"], check: "C5" },
  downstream: { kinds: ["pump"], check: "C2" },
  canBeBlockedIn: { kinds: ["line", "exchanger"], check: "C6" },
  blockedInPressure: { kinds: ["line", "exchanger"], check: "C6" },
  blockedInTemperature: { kinds: ["line", "exchanger"], check: "C6" },
  maxTemperature: { kinds: ["line", "exchanger"], check: "C6" },
  thermalExpansionCoeff: { kinds: ["line", "exchanger"], check: "C6" },
  compressibility: { kinds: ["line", "exchanger"], check: "C6" },
  bulkModulus: { kinds: ["line", "exchanger"], check: "C6" },
  setPressure: { kinds: ["psv"], check: "C3" },
  ratedCapacity: { kinds: ["psv"], check: "C5" },
};

export interface RegisterError {
  line: number;
  message: string;
}

export interface RegisterRead {
  items: Equipment[];
  errors: RegisterError[];
}

/**
 * The engine reads a bare bar or psi as absolute, as SI does, but a register
 * exported from a plant system often writes "bar" for gauge. P-101's suction
 * of 1.5 barg written as 1.5 bar reads 1.01 bar low, and the headline change
 * drops from 10.80 to 9.78 barg against E-101's 10.00. For a pressure a check
 * compares, the row must say which (Pa, kPa and MPa stay absolute, as SI).
 */
const AMBIGUOUS_PRESSURE: Readonly<Record<string, string>> = { bar: "barg or bara", psi: "psig or psia" };

/**
 * The units a field accepts, for the message when a row's unit is unknown:
 * a plant export writes "°C", "bar(g)" or "BARG", and the refusal should say
 * what to write instead.
 */
function unitsFor(kind: Kind): string[] {
  return units.knownUnits().filter((u) => units.sameDim(units.q(1, u).dim, kind.dim) && !(kind.floor === "pressure" && u in AMBIGUOUS_PRESSURE));
}

/**
 * A field kept as given is never read by a check, so a misspelt one is lost
 * quietly: `alarmhigh` for `alarmHigh` leaves V-201 with no alarm on record,
 * C3 takes it as absent, and an alarm above the trip passes. A name that
 * differs from a field the checks read only in case, or by one letter, is
 * refused as the field it was meant to be.
 */
function nearField(field: string): string | undefined {
  const lower = field.toLowerCase();
  for (const known of [...Object.keys(FIELD_KINDS), "downstream"]) {
    if (known === field) return undefined;
    if (known.toLowerCase() === lower || (known.length >= 5 && oneEditApart(known.toLowerCase(), lower))) return known;
  }
  return undefined;
}

/** True when a and b differ by exactly one inserted, deleted or replaced character. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function belowFloor(kind: Kind, x: units.Quantity): string | null {
  if (kind.floor === "pressure") return x.si < 0 ? "is below absolute zero pressure" : null;
  if (kind.floor === "temperature") return x.si <= 0 ? "is at or below absolute zero" : null;
  if ((kind.floor === "zero" || kind.floor === "positive") && x.si < 0) return "cannot be negative";
  if (kind.floor === "positive" && x.si === 0) return "must be more than zero; if the value is not known, leave the row out";
  return null;
}

/**
 * Split CSV text into rows of cells (RFC 4180: quotes, doubled quotes, CRLF), and name the first
 * broken quote: one that never closes, or one with text after its closing quote. Either way the rows
 * after it have been read as text of one cell, so nothing in the file can be trusted.
 */
function splitCsv(text: string): { rows: string[][]; fault?: RegisterError } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  /** The row the cell's quote opened on; undefined in a cell with no quote. */
  let opened: number | undefined;
  let fault: RegisterError | undefined;
  let i = 0;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // drop a spreadsheet's BOM
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === "" && opened === undefined) {
      quoted = true;
      opened = rows.length + 1;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      opened = undefined;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      opened = undefined;
      if (ch === "\r" && src[i + 1] === "\n") i++;
    } else {
      if (opened !== undefined && ch.trim() !== "") {
        fault ??= { line: opened, message: 'a quoted cell that opens on this line has text after its closing quote; close the quote where the cell ends, and write "" for a quote mark inside it' };
      }
      cell += ch;
    }
    i++;
  }
  if (quoted) fault ??= { line: opened!, message: "a quoted cell opens on this line and is never closed, so every row after it would be read as part of that cell; close the quote" };
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return fault ? { rows, fault } : { rows };
}

/** The rows of cells in CSV text. */
export function parseCsv(text: string): string[][] {
  return splitCsv(text).rows;
}

function list(s: string): string[] {
  return s
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** Read a register. `items` is empty whenever `errors` is not. */
export function readRegister(text: string): RegisterRead {
  const errors: RegisterError[] = [];
  const fail = (line: number, message: string) => {
    if (errors.length < 50) errors.push({ line, message });
  };
  const { rows, fault } = splitCsv(text);
  if (rows.length === 0) return { items: [], errors: [{ line: 1, message: "the file is empty" }] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  if (header.join(",") !== REGISTER_COLUMNS.join(",")) {
    // A spreadsheet set to a European locale saves "CSV" with semicolons; some tools save tabs.
    const sep = header.length === 1 ? [";", "\t"].find((c) => header[0]!.split(c).map((h) => h.trim()).join(",") === REGISTER_COLUMNS.join(",")) : undefined;
    const why = sep ? `; this file separates columns with ${sep === ";" ? "semicolons" : "tabs"}, so save it as comma-separated CSV` : "";
    return { items: [], errors: [{ line: 1, message: `the first line must be exactly: ${REGISTER_COLUMNS.join(",")}${why}` }] };
  }
  if (rows.length - 1 > MAX_REGISTER_ROWS) {
    return { items: [], errors: [{ line: MAX_REGISTER_ROWS + 2, message: `more than ${MAX_REGISTER_ROWS} rows` }] };
  }

  if (fault) return { items: [], errors: [fault] };

  const byTag = new Map<string, Equipment & { line: number }>();
  // Tags that differ only in letter case would import as two items, splitting
  // one item's values and getting round the "given twice" check.
  const byFolded = new Map<string, Equipment & { line: number }>();
  const seen = new Set<string>();
  const psvLine = new Map<string, number>();
  const downLine = new Map<string, number>();

  rows.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    if (cells.every((c) => c.trim() === "")) return; // blank line
    if (cells.length !== REGISTER_COLUMNS.length) {
      fail(line, `expected ${REGISTER_COLUMNS.length} columns, found ${cells.length}`);
      return;
    }
    const [tag, kind, name, field, value, unit, source, ref] = cells.map((c) => c.trim()) as [string, string, string, string, string, string, string, string];
    if (!TAG.test(tag)) return fail(line, `tag "${tag}" is not a valid tag`);
    let item = byTag.get(tag);
    if (!item) {
      const other = byFolded.get(tag.toUpperCase());
      if (other) return fail(line, `tag "${tag}" differs from "${other.tag}" on line ${other.line} only in letter case; write one spelling`);
      if (!KINDS.has(kind)) return fail(line, `${tag}: kind "${kind}" must be one of ${[...KINDS].join(", ")}`);
      item = { tag, kind: kind as EquipmentKind, design: {}, line };
      byTag.set(tag, item);
      byFolded.set(tag.toUpperCase(), item);
    } else if (kind && kind !== item.kind) {
      return fail(line, `${tag}: kind "${kind}" contradicts "${item.kind}" on line ${item.line}`);
    }
    if (name) {
      if (Array.from(name).length > 255) return fail(line, `${tag}: name is longer than 255 characters`);
      if (item.name !== undefined && item.name !== name) return fail(line, `${tag}: name "${name}" contradicts "${item.name}"`);
      item.name = name;
    }
    if (!field) {
      // Only a row with nothing to record declares the item; a value here would be lost without a word.
      if (value || unit) return fail(line, `${tag}: ${value ? `the value ${[value, unit].filter(Boolean).join(" ")}` : `the unit ${unit}`} has no field name; name the field, or leave the value and the unit blank to only declare the item`);
      return;
    }
    const key = `${tag}\u0000${field}`;
    if (seen.has(key)) return fail(line, `${tag}.${field} is given twice`);
    seen.add(key);
    const only = Object.hasOwn(ONLY_ON, field) ? ONLY_ON[field] : undefined;
    if (only && !only.kinds.includes(item.kind)) {
      const an = (k: string) => (/^[aeiou]/.test(k) ? `an ${k}` : `a ${k}`);
      const on = only.kinds.map(an).join(" or ");
      return fail(line, `${tag}: ${field} belongs on ${on}, but ${tag} is ${an(item.kind)}; ${only.check} reads it only on ${on}, so correct the kind or move the value`);
    }

    if (field === "downstream") {
      item.downstream = list(value);
      downLine.set(tag, line);
      return;
    }
    if (field === "reliefBasis.psvTag") {
      if (!TAG.test(value)) return fail(line, `${tag}: relief valve tag "${value}" is not a valid tag`);
      item.reliefBasis = { psvTag: value, scenariosCovered: item.reliefBasis?.scenariosCovered ?? [] };
      psvLine.set(tag, line);
      return;
    }
    if (field === "reliefBasis.scenarios") {
      item.reliefBasis = { psvTag: item.reliefBasis?.psvTag ?? "", scenariosCovered: list(value) };
      return;
    }
    if (!FIELD.test(field)) {
      // design_pressure, "alarm high", Design-Pressure: name the field it most likely means.
      const squashed = field.replace(/[\s_.-]+/g, "");
      const known = [...Object.keys(FIELD_KINDS), "downstream"];
      const meant = FIELD.test(squashed) ? (known.find((k) => k.toLowerCase() === squashed.toLowerCase()) ?? nearField(squashed)) : undefined;
      if (meant) return fail(line, `${tag}: field "${field}" looks like "${meant}"; write it exactly, or the checks never read it`);
      return fail(line, `${tag}: field "${field}" is not a valid field name`);
    }
    const want = Object.hasOwn(FIELD_KINDS, field) ? FIELD_KINDS[field] : undefined;
    const meant = want === undefined ? nearField(field) : undefined;
    if (meant) return fail(line, `${tag}: field "${field}" looks like "${meant}"; write it exactly, or the checks never read it`);
    const yesNo = value.toLowerCase();
    if (!unit && (yesNo === "true" || yesNo === "false")) {
      if (want && want !== "yes/no") return fail(line, `${tag}.${field}: must be a ${want.name} with a unit (such as ${want.example}), not ${value}`);
      (item.design as Record<string, unknown>)[field] = yesNo === "true";
      return;
    }
    if (want === "yes/no") {
      const isYesNo = yesNo === "true" || yesNo === "false";
      // The panel shows this field as yes or no; say which word the register takes.
      const word = /^(yes|y)$/.test(yesNo) ? "; write true" : /^(no|n)$/.test(yesNo) ? "; write false" : "";
      return fail(line, isYesNo ? `${tag}.${field}: a yes/no takes no unit` : `${tag}.${field}: must be true or false, not "${value}"${word}`);
    }
    if (!NUMBER.test(value) || !Number.isFinite(Number(value))) {
      // "9,5" is a decimal comma; "1,000" could be one thousand or one: write the number with a point and no separators.
      const point = value.replace(",", ".");
      const either = /,\d{3}$/.test(value) ? `${point} or ${value.replace(",", "")}` : point;
      const comma = /^[+-]?\d+,\d+$/.test(value) ? `; write it with a decimal point and no thousands separator (${either})` : "";
      return fail(line, `${tag}.${field}: "${value}" is not a number${comma}`);
    }
    if (!unit) return fail(line, `${tag}.${field}: a number needs a unit`);
    let quantity: units.Quantity;
    try {
      quantity = units.q(Number(value), unit);
    } catch (err) {
      const hint = want ? ` (use ${unitsFor(want).join(", ")})` : "";
      return fail(line, `${tag}.${field}: ${(err as Error).message}${hint}`);
    }
    if (want && !units.sameDim(quantity.dim, want.dim)) {
      return fail(line, `${tag}.${field}: "${unit}" is not a ${want.name} unit (use one such as ${want.example})`);
    }
    const plain = want?.floor === "pressure" ? AMBIGUOUS_PRESSURE[unit] : undefined;
    if (plain) return fail(line, `${tag}.${field}: "${unit}" does not say gauge or absolute; write ${plain}`);
    const below = want ? belowFloor(want, quantity) : null;
    if (below) return fail(line, `${tag}.${field}: ${value} ${unit} ${below}`);
    if (!source) return fail(line, `${tag}.${field}: a number needs a source (one of ${[...SOURCES].join(", ")})`);
    const src = source.toUpperCase();
    if (!SOURCES.has(src)) return fail(line, `${tag}.${field}: source "${source}" must be one of ${[...SOURCES].join(", ")}`);
    const m: Measured = { value: Number(value), unit, source: src as DataSource };
    if (ref) m.ref = ref;
    item.design[field] = m;
  });

  for (const item of byTag.values()) {
    const rb = item.reliefBasis;
    if (rb && !rb.psvTag) fail(item.line, `${item.tag}: relief scenarios are given but no reliefBasis.psvTag`);
    if (rb?.psvTag) {
      const psv = byTag.get(rb.psvTag);
      if (!psv) fail(psvLine.get(item.tag) ?? item.line, `${item.tag}: relief valve ${rb.psvTag} is not in the register`);
      else if (psv.kind !== "psv") fail(psvLine.get(item.tag) ?? item.line, `${item.tag}: ${rb.psvTag} is a ${psv.kind}, not a relief valve`);
    }
    // The highest liquid temperature includes the one the line is closed in at. Below it, C6
    // reads "no warming" and checks only the closed-in pressure: L-101's 25 °C closed-in
    // temperature written as 77 (its °F number) turns its C6 BLOCK into a pass.
    const t0 = item.design["blockedInTemperature"] as Measured | undefined;
    const t1 = item.design["maxTemperature"] as Measured | undefined;
    if (t0 && t1 && typeof t0 === "object" && typeof t1 === "object") {
      const k0 = units.q(t0.value, t0.unit).si;
      const k1 = units.q(t1.value, t1.unit).si;
      if (k1 < k0) {
        const asF = t0.unit === "degC" ? ` (if ${t0.value} is in °F, it is about ${Number(((t0.value - 32) / 1.8).toFixed(1))} degC)` : "";
        fail(item.line, `${item.tag}: maxTemperature ${t1.value} ${t1.unit} is below blockedInTemperature ${t0.value} ${t0.unit}; the highest temperature includes the one it is closed in at, so one of them is wrong${asF}`);
      }
    }
    for (const t of item.downstream ?? []) {
      if (t === item.tag) fail(downLine.get(item.tag) ?? item.line, `${item.tag}: lists itself as downstream`);
      else if (!byTag.has(t)) fail(downLine.get(item.tag) ?? item.line, `${item.tag}: downstream ${t} is not in the register`);
    }
  }
  if (byTag.size === 0 && errors.length === 0) fail(2, "the register has no equipment");
  if (errors.length) return { items: [], errors };
  return {
    items: [...byTag.values()].map(({ line: _line, ...e }) => e as Equipment),
    errors: [],
  };
}

function csvCell(s: string): string {
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Write a register in the same format readRegister reads. */
export function writeRegister(items: Equipment[]): string {
  const out: string[][] = [[...REGISTER_COLUMNS]];
  for (const e of items) {
    const first = { kind: e.kind, name: e.name ?? "" };
    const row = (field: string, value: string, unit = "", source = "", ref = "") => {
      out.push([e.tag, first.kind, first.name, field, value, unit, source, ref]);
      first.name = ""; // name once per item
    };
    const fields = Object.entries(e.design ?? {});
    if (fields.length === 0 && !e.downstream && !e.reliefBasis) row("", "");
    for (const [k, v] of fields as [string, unknown][]) {
      if (typeof v === "boolean") row(k, String(v));
      else {
        const m = v as Measured;
        row(k, String(m.value), m.unit, m.source, m.ref ?? "");
      }
    }
    if (e.downstream) row("downstream", e.downstream.join("; "));
    if (e.reliefBasis) {
      row("reliefBasis.psvTag", e.reliefBasis.psvTag);
      row("reliefBasis.scenarios", e.reliefBasis.scenariosCovered.join("; "));
    }
  }
  return out.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

export interface RegisterDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: number;
}

/** What an import would do to the current register, by tag. */
export function diffRegister(current: Equipment[], next: Equipment[]): RegisterDiff {
  const now = new Map(current.map((e) => [e.tag, hashOf(e)]));
  const after = new Map(next.map((e) => [e.tag, hashOf(e)]));
  const added = next.filter((e) => !now.has(e.tag)).map((e) => e.tag);
  const removed = current.filter((e) => !after.has(e.tag)).map((e) => e.tag);
  const changed = next.filter((e) => now.has(e.tag) && now.get(e.tag) !== after.get(e.tag)).map((e) => e.tag);
  return { added, removed, changed, unchanged: next.length - added.length - changed.length };
}

/**
 * Values an import would move ten times or more, compared in absolute SI
 * (Pa absolute, K), so gauge and °C offsets cannot raise a false alarm and a
 * value restated in another unit (10 barg as 145.0 psig) is not flagged. The
 * register is the design basis every check reads: a density of 0.85 kg/m3
 * for 850, or a design pressure of 145 barg for 10, would quietly turn a
 * BLOCK into an allowed change. Shown before import, never enforced. The rule
 * is the engine's own (magnitudeShift), which refuses such a value in a change.
 */
export const MAX_SUSPECTS = 20;

export function unitSuspects(current: Equipment[], next: Equipment[]): string[] {
  const out: string[] = [];
  const now = new Map(current.map((e) => [e.tag, e]));
  for (const e of next) {
    const before = now.get(e.tag);
    if (!before) continue;
    for (const [field, raw] of Object.entries(e.design)) {
      const a = before.design[field];
      const b = raw as Measured | undefined;
      if (!a || !b || typeof a !== "object" || typeof b !== "object") continue;
      const how = magnitudeShift(field, a, b);
      if (!how) continue;
      out.push(`${e.tag}.${field}: ${a.value} ${a.unit} → ${b.value} ${b.unit}, ${how}`);
      if (out.length >= MAX_SUSPECTS) return out;
    }
  }
  return out;
}

const sig = (x: number) => Number(x.toPrecision(3));

/**
 * Liquid properties outside the usual range for a liquid, on the side that lowers the
 * pressure a check computes. With nothing on record for the field (a first
 * import, a new item), the ten-times check has nothing to compare with, so a
 * datasheet unit slip went unflagged: L-101's compressibility copied in 1/psi
 * (3.09e-6) under 1/Pa made closing it in NEEDS_MOC at 3.0 barg, allowed,
 * instead of BLOCK at 36.82 barg. The bounds are wide (liquid hydrogen is
 * about 71 kg/m3; light hydrocarbons near their critical point reach a few
 * 1e-9 1/Pa), and like the ten-times check they are shown, never enforced.
 */
const LIQUID_RANGE: Readonly<Record<string, { side: "below" | "above"; si: number; typical: string; hint?: (m: Measured) => string }>> = {
  compressibility: {
    side: "above",
    si: 1e-8,
    typical: "water is about 4.5e-10 1/Pa, a light hydrocarbon about 2e-9",
    hint: (m) => `; if it is per psi, it is about ${sig(m.value / 6894.757)} 1/Pa, per bar about ${sig(m.value / 1e5)} 1/Pa`,
  },
  bulkModulus: {
    side: "below",
    si: 1e8,
    typical: "water is about 2200 MPa (2.2 GPa)",
    hint: (m) => (m.unit === "MPa" ? `; if it is in GPa, it is ${sig(m.value * 1000)} MPa` : ""),
  },
  thermalExpansionCoeff: {
    side: "below",
    si: 1e-5,
    typical: "water is about 2.1e-4 1/K at 20 °C, and falls toward zero only near 4 °C",
  },
  densityMax: {
    side: "below",
    si: 100,
    typical: "water is 1000 kg/m3; only liquid hydrogen is lighter than 100",
    hint: (m) => (m.unit === "kg/m3" && m.value < 10 ? `; a specific gravity of ${m.value} is about ${sig(m.value * 1000)} kg/m3` : ""),
  },
};

export function liquidRangeSuspects(current: Equipment[], next: Equipment[]): string[] {
  const out: string[] = [];
  const now = new Map(current.map((e) => [e.tag, e]));
  for (const e of next) {
    for (const [field, r] of Object.entries(LIQUID_RANGE)) {
      const m = e.design[field] as Measured | undefined;
      if (!m || typeof m !== "object" || typeof m.value !== "number") continue;
      // With a value on record, the ten-times check compares against it instead.
      if (now.get(e.tag)?.design[field] !== undefined) continue;
      let si: number;
      try {
        si = units.q(m.value, m.unit).si;
      } catch {
        continue;
      }
      if (r.side === "above" ? si <= r.si : si >= r.si) continue;
      out.push(`${e.tag}.${field}: ${m.value} ${m.unit} is ${r.side === "above" ? "above" : "below"} the usual range for a liquid (${r.typical})${r.hint ? r.hint(m) : ""}`);
      if (out.length >= MAX_SUSPECTS) return out;
    }
  }
  return out;
}

/**
 * Values on record that an import would drop from an item it keeps: a field a
 * check reads, the relief valve named in the relief basis, or a downstream
 * item. A check takes a missing alarm, trip or operating limit as absent (C3)
 * and compares no relief valve the record does not name (C3, C5), so a row
 * left out of an export quietly weakens the checks; the diff alone says only
 * "Changed: V-201". Shown before import, never enforced: removing a layer can
 * be a real change.
 */
export function droppedValues(current: Equipment[], next: Equipment[]): string[] {
  const out: string[] = [];
  const after = new Map(next.map((e) => [e.tag, e]));
  const shown = (v: unknown) => (typeof v === "object" && v !== null && "value" in v ? `${(v as Measured).value} ${(v as Measured).unit}` : String(v));
  for (const e of current) {
    const n = after.get(e.tag);
    if (!n) continue;
    for (const [field, v] of Object.entries(e.design)) {
      if (Object.hasOwn(FIELD_KINDS, field) && !Object.hasOwn(n.design, field)) out.push(`${e.tag}.${field}: ${shown(v)} on record, not in the import`);
    }
    if (e.reliefBasis?.psvTag && !n.reliefBasis?.psvTag) out.push(`${e.tag}.reliefBasis.psvTag: ${e.reliefBasis.psvTag} on record, not in the import`);
    for (const t of e.downstream ?? []) {
      if (!(n.downstream ?? []).includes(t)) out.push(`${e.tag}.downstream: ${t} on record, not in the import`);
    }
    if (out.length >= MAX_SUSPECTS) return out.slice(0, MAX_SUSPECTS);
  }
  return out;
}
