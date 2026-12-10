/**
 * Shared contracts between the engine, the Forge app, the test vectors and
 * the independent verifiers. Change these only with both authors agreeing.
 */

/**
 * Where a value came from. CONSTANT is a fixed value of the method (g in
 * C2), not something a person entered or a datasheet gave.
 */
export type DataSource = "VENDOR" | "DATASHEET" | "ESTIMATE" | "USER" | "CONSTANT";

/** A serialisable measured value with its unit and where it came from. */
export interface Measured {
  value: number;
  unit: string;
  source: DataSource;
  ref?: string;
}

export type EquipmentKind = "pump" | "exchanger" | "vessel" | "psv" | "transmitter" | "line";

export interface ReliefBasis {
  psvTag: string;
  scenariosCovered: string[];
}

/**
 * An input that is not a number with a unit (a date, a time, a list of
 * relief scenarios), shown exactly as the check read it.
 */
export interface TextInput {
  value: string;
  source?: DataSource;
  ref?: string;
}

export interface Equipment {
  tag: string;
  kind: EquipmentKind;
  name?: string;
  design: Record<string, Measured>;
  downstream?: string[];
  reliefBasis?: ReliefBasis;
}

export interface Change {
  id: string;
  assetTag: string;
  type: "permanent" | "temporary";
  summary?: string;
  oldSpec: Record<string, unknown>;
  newSpec: Record<string, unknown>;
  proposedSetpoints?: Record<string, Measured>;
  expiry?: string;
}

export type Status = "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA";

/** Worst first. */
export const STATUS_SEVERITY: Record<Status, number> = {
  BLOCK: 3,
  NEEDS_DATA: 2,
  NEEDS_MOC: 1,
  PASS: 0,
};

export interface ValueWithUnit {
  value: number;
  unit: string;
}

export interface CheckResult {
  checkId: string;
  status: Status;
  inputs: Record<string, Measured>;
  /** Inputs the check read that are not numbers (C1 text fields, C4 times, C5 scenarios). */
  textInputs?: Record<string, TextInput>;
  outputs: Record<string, ValueWithUnit>;
  formula: string;
  formulaVersion: string;
  arithmetic: string[];
  limitHit?: { name: string; limit: ValueWithUnit; value: ValueWithUnit };
  estimate: boolean;
  citations: string[];
  notes: string[];
}

export interface Verdict {
  changeId: string;
  status: Status;
  results: CheckResult[];
  computedAt: string;
  engineVersion: string;
  signedBy?: string;
}

export interface EngineConfig {
  /**
   * Gravitational acceleration. Default 9.81 m/s², the value the engineering
   * basis and the shared vectors use, so the panel, the agent, the MCP tools and
   * the docs show the same number. Standard gravity (9.80665) would lower p_max
   * by about 0.03%.
   */
  g: Measured;
  /**
   * When a result rests on an estimate and lands within this fraction of the
   * limit (gauge), the verdict is NEEDS_DATA instead of PASS. Site-configurable.
   */
  estimateBand: number;
  /**
   * The time the verdict is computed for, ISO 8601. evaluate() sets it from its
   * own clock argument, so every check (C4's expiry test in particular) reads
   * the same instant and stays a pure function of its inputs. It must carry a
   * UTC offset (Z or ±HH:MM): evaluate() refuses one without, and C4 called
   * alone is NEEDS_DATA, rather than read it in the server's time zone.
   */
  now?: string;
  /**
   * The site's UTC offset, "±HH:MM" between -12:00 and +14:00 (India: "+05:30").
   * C4 ends a date-only expiry at local midnight here, and reads an expiry time
   * written with no offset here. Unset: UTC+14:00, the earliest a date ends
   * anywhere, so the clock blocks early rather than late. A site that changes
   * its clocks for summer gives its summer offset (never late; up to an hour
   * early in winter). An offset C4 cannot read makes it NEEDS_DATA.
   */
  siteUtcOffset?: string;
}

export const DEFAULT_CONFIG: EngineConfig = {
  g: { value: 9.81, unit: "m/s2", source: "CONSTANT", ref: "engineering basis value" },
  estimateBand: 0.1,
};

export interface Check {
  id: string;
  version: string;
  title: string;
  appliesTo(change: Change, plant: Equipment[]): boolean;
  run(change: Change, plant: Equipment[], config: EngineConfig): CheckResult;
}

/** Thrown for physically impossible input. Missing data is NEEDS_DATA, not an error. */
export class EngineInputError extends Error {
  override name = "EngineInputError";
}
