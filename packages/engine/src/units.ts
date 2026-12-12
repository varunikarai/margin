/**
 * Typed physical quantities.
 *
 * Every quantity is stored in SI with its dimension vector [M, L, T, Θ].
 * Adding or comparing quantities with different dimensions throws, so a
 * pressure can never be added to a length by mistake.
 *
 * Pressures are stored as ABSOLUTE pascals. Gauge units (barg, psig) are
 * converted with the standard atmosphere, 101 325 Pa.
 */

export type Dim = readonly [m: number, l: number, t: number, theta: number];

export interface Quantity {
  readonly si: number;
  readonly dim: Dim;
}

export class DimensionError extends Error {
  override name = "DimensionError";
}

export class UnitError extends Error {
  override name = "UnitError";
}

export const ATM_PA = 101_325;

export const DIM = {
  none: [0, 0, 0, 0],
  length: [0, 1, 0, 0],
  pressure: [1, -1, -2, 0],
  density: [1, -3, 0, 0],
  acceleration: [0, 1, -2, 0],
  frequency: [0, 0, -1, 0],
  temperature: [0, 0, 0, 1],
  perKelvin: [0, 0, 0, -1],
  perPascal: [-1, 1, 2, 0],
  pressurePerKelvin: [1, -1, -2, -1],
  volumeFlow: [0, 3, -1, 0],
} as const satisfies Record<string, Dim>;

interface UnitDef {
  dim: Dim;
  factor: number; // SI per unit
  offset: number; // SI offset added after scaling
}

const PSI_PA = 6_894.757_293_168;

const UNITS: Record<string, UnitDef> = {
  // dimensionless
  "1": { dim: DIM.none, factor: 1, offset: 0 },
  // length
  m: { dim: DIM.length, factor: 1, offset: 0 },
  mm: { dim: DIM.length, factor: 1e-3, offset: 0 },
  ft: { dim: DIM.length, factor: 0.3048, offset: 0 },
  in: { dim: DIM.length, factor: 0.0254, offset: 0 },
  // pressure, absolute or differential
  Pa: { dim: DIM.pressure, factor: 1, offset: 0 },
  kPa: { dim: DIM.pressure, factor: 1e3, offset: 0 },
  MPa: { dim: DIM.pressure, factor: 1e6, offset: 0 },
  bar: { dim: DIM.pressure, factor: 1e5, offset: 0 },
  bara: { dim: DIM.pressure, factor: 1e5, offset: 0 },
  psi: { dim: DIM.pressure, factor: PSI_PA, offset: 0 },
  psia: { dim: DIM.pressure, factor: PSI_PA, offset: 0 },
  // pressure, gauge (stored absolute)
  barg: { dim: DIM.pressure, factor: 1e5, offset: ATM_PA },
  kPag: { dim: DIM.pressure, factor: 1e3, offset: ATM_PA },
  psig: { dim: DIM.pressure, factor: PSI_PA, offset: ATM_PA },
  // density
  "kg/m3": { dim: DIM.density, factor: 1, offset: 0 },
  // acceleration
  "m/s2": { dim: DIM.acceleration, factor: 1, offset: 0 },
  // volumetric flow
  "m3/s": { dim: DIM.volumeFlow, factor: 1, offset: 0 },
  "m3/h": { dim: DIM.volumeFlow, factor: 1 / 3600, offset: 0 },
  // rotational speed
  rpm: { dim: DIM.frequency, factor: 1 / 60, offset: 0 },
  "1/s": { dim: DIM.frequency, factor: 1, offset: 0 },
  // temperature
  K: { dim: DIM.temperature, factor: 1, offset: 0 },
  degC: { dim: DIM.temperature, factor: 1, offset: 273.15 },
  degF: { dim: DIM.temperature, factor: 5 / 9, offset: (459.67 * 5) / 9 },
  // material properties
  "1/K": { dim: DIM.perKelvin, factor: 1, offset: 0 },
  "1/Pa": { dim: DIM.perPascal, factor: 1, offset: 0 },
  "bar/K": { dim: DIM.pressurePerKelvin, factor: 1e5, offset: 0 },
};

export function knownUnits(): string[] {
  return Object.keys(UNITS);
}

function def(unit: string): UnitDef {
  // Own keys only: "toString" or "constructor" must not find Object.prototype and read as a unit.
  const d = Object.hasOwn(UNITS, unit) ? UNITS[unit] : undefined;
  if (!d) throw new UnitError(`Unknown unit "${unit}"`);
  return d;
}

export function sameDim(a: Dim, b: Dim): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function requireSameDim(a: Quantity, b: Quantity, op: string): void {
  if (!sameDim(a.dim, b.dim)) {
    throw new DimensionError(`Cannot ${op} quantities of dimension [${a.dim}] and [${b.dim}]`);
  }
}

export function q(value: number, unit: string): Quantity {
  if (!Number.isFinite(value)) throw new UnitError(`Non-finite value ${value} ${unit}`);
  const d = def(unit);
  return { si: value * d.factor + d.offset, dim: d.dim };
}

/** A pure SI quantity of the given dimension. */
export function si(value: number, dim: Dim): Quantity {
  return { si: value, dim };
}

export function to(x: Quantity, unit: string): number {
  const d = def(unit);
  if (!sameDim(x.dim, d.dim)) {
    throw new DimensionError(`Cannot express dimension [${x.dim}] in ${unit}`);
  }
  return (x.si - d.offset) / d.factor;
}

/** Convert a difference (no offset), e.g. a pressure rise in bar. */
export function toDelta(x: Quantity, unit: string): number {
  const d = def(unit);
  if (!sameDim(x.dim, d.dim)) {
    throw new DimensionError(`Cannot express dimension [${x.dim}] in ${unit}`);
  }
  return x.si / d.factor;
}

export function add(a: Quantity, b: Quantity): Quantity {
  requireSameDim(a, b, "add");
  return { si: a.si + b.si, dim: a.dim };
}

export function sub(a: Quantity, b: Quantity): Quantity {
  requireSameDim(a, b, "subtract");
  return { si: a.si - b.si, dim: a.dim };
}

export function mul(a: Quantity, b: Quantity): Quantity {
  return {
    si: a.si * b.si,
    dim: [a.dim[0] + b.dim[0], a.dim[1] + b.dim[1], a.dim[2] + b.dim[2], a.dim[3] + b.dim[3]],
  };
}

export function div(a: Quantity, b: Quantity): Quantity {
  return {
    si: a.si / b.si,
    dim: [a.dim[0] - b.dim[0], a.dim[1] - b.dim[1], a.dim[2] - b.dim[2], a.dim[3] - b.dim[3]],
  };
}

export function scale(a: Quantity, k: number): Quantity {
  return { si: a.si * k, dim: a.dim };
}

/** Ratio of two quantities of the same dimension, as a plain number. */
export function ratio(a: Quantity, b: Quantity): number {
  requireSameDim(a, b, "divide");
  return a.si / b.si;
}

export function compare(a: Quantity, b: Quantity): -1 | 0 | 1 {
  requireSameDim(a, b, "compare");
  return a.si < b.si ? -1 : a.si > b.si ? 1 : 0;
}

export function fmt(x: Quantity, unit: string, digits = 4): string {
  return `${to(x, unit).toFixed(digits)} ${unit}`;
}

export function fmtDelta(x: Quantity, unit: string, digits = 4): string {
  return `${toDelta(x, unit).toFixed(digits)} ${unit}`;
}
