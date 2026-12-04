/**
 * "Show the maths": everything a reviewer needs to redo one check by hand,
 * taken from the engine's own result. Pure: no Forge APIs.
 *
 * - the formula and its version, as the engine ran them;
 * - every input with its unit, where it came from (VENDOR, DATASHEET,
 *   ESTIMATE, USER) and the reference on record (curve, nameplate, datasheet);
 * - every result the check computed;
 * - the sources the formula rests on.
 *
 * Input names are the register's field names ("designPressure", or
 * "E-201.designPressure" for another item's value; ".new" is the proposed
 * value), so each one can be found in the equipment register as it is.
 * Nothing here is computed: inputs are shown exactly as recorded, results to
 * six significant figures (the arithmetic lines carry the working).
 */

import type { CheckResult, DataSource } from "@margin/engine";

export interface MathsValue {
  name: string;
  value: string;
  unit: string;
  source?: DataSource;
  ref?: string;
}

export interface Maths {
  formula: string;
  inputs: MathsValue[];
  results: MathsValue[];
  citations: string[];
}

export const NO_MATHS: Maths = { formula: "", inputs: [], results: [], citations: [] };

/** A computed number to six significant figures, without float noise or trailing zeros. */
export function sig6(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  return String(Number(x.toPrecision(6)));
}

export function mathsOf(r: CheckResult): Maths {
  return {
    formula: r.formula,
    inputs: Object.entries(r.inputs).map(([name, m]) => {
      const v: MathsValue = { name, value: String(m.value), unit: m.unit, source: m.source };
      if (m.ref) v.ref = m.ref;
      return v;
    }),
    results: Object.entries(r.outputs).map(([name, o]) => ({ name, value: sig6(o.value), unit: o.unit })),
    citations: [...r.citations],
  };
}
