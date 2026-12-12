/**
 * The three approval gates the benchmark compares, each as defined in
 * benchmark/README.md (committed with the cases, before this file existed).
 */

import { type Change, type Equipment, type EngineConfig, type Status, DEFAULT_CONFIG, EngineInputError, evaluate } from "@margin/engine";
import { ALLOWED_ON_APPROVAL } from "../apps/forge/backend/core/verdict.ts";

export interface Form {
  description?: string;
  asset?: string;
  changeType?: string;
  justification?: string;
  hazardReview?: string;
  approver?: string;
  endDate?: string;
}

export interface BenchCase {
  id: string;
  title: string;
  origin: "public" | "constructed";
  targetCheck: string;
  edge?: string;
  source?: { title: string; url: string; facts: string[]; assumed: string[] };
  config: { now: string; siteUtcOffset?: string };
  plant: Equipment[];
  approvedChange?: Change;
  change: Change;
  form: Form;
  expected: { verdict: Status; rationale: string };
}

export interface GateDecision {
  allowed: boolean;
  /** Margin only: the engine's verdict. */
  verdict?: Status;
  /** Refused for missing data: a NEEDS_DATA verdict, or a blank form field. */
  needsData: boolean;
  reason: string;
  /** Margin only: each check the engine ran and its status. */
  checks?: Record<string, Status>;
}

export interface Gate {
  id: "status-only" | "checklist" | "margin";
  name: string;
  decide(c: BenchCase): GateDecision;
}

const blank = (v: unknown): boolean => typeof v !== "string" || v.trim() === "";

/** Any change with an approver on the form passes. Nothing else is read. */
export const statusOnly: Gate = {
  id: "status-only",
  name: "Status-only",
  decide(c) {
    return blank(c.form.approver)
      ? { allowed: false, needsData: false, reason: "no approver on the form" }
      : { allowed: true, needsData: false, reason: `approved by ${c.form.approver!.trim()}` };
  },
};

/** The fields a typical MOC form requires before it can be approved. */
export const REQUIRED_FIELDS: readonly (keyof Form)[] = ["description", "asset", "changeType", "justification", "hazardReview", "approver"];

/** Refuses when a required field is blank; otherwise lets the change through. */
export const checklist: Gate = {
  id: "checklist",
  name: "Checklist",
  decide(c) {
    const required = c.form.changeType === "temporary" ? [...REQUIRED_FIELDS, "endDate" as const] : REQUIRED_FIELDS;
    const missing = required.filter((f) => blank(c.form[f]));
    return missing.length > 0
      ? { allowed: false, needsData: true, reason: `blank: ${missing.join(", ")}` }
      : { allowed: true, needsData: false, reason: "every required field filled" };
  },
};

/**
 * Margin's engine on the change as it stands at the gate. PASS and NEEDS_MOC
 * go through (the Jira gate's ALLOWED_ON_APPROVAL); an impossible input is
 * NEEDS_DATA, as the Forge app shows it.
 */
export const margin: Gate = {
  id: "margin",
  name: "Margin",
  decide(c) {
    const config: EngineConfig = { ...DEFAULT_CONFIG, ...c.config };
    let verdict: Status;
    let reason: string;
    let checks: Record<string, Status> = {};
    try {
      const v = evaluate(c.change, c.plant, config);
      verdict = v.status;
      checks = Object.fromEntries(v.results.map((r) => [r.checkId, r.status]));
      reason = v.results.map((r) => `${r.checkId} ${r.status}`).join(", ");
    } catch (err) {
      if (!(err instanceof EngineInputError)) throw err;
      verdict = "NEEDS_DATA";
      reason = `input rejected: ${err.message}`;
    }
    return { allowed: ALLOWED_ON_APPROVAL.has(verdict), verdict, needsData: verdict === "NEEDS_DATA", reason, checks };
  },
};

export const GATES: readonly Gate[] = [statusOnly, checklist, margin];

/** What a case should get: refused when the expected verdict is BLOCK or NEEDS_DATA. */
export function shouldRefuse(c: BenchCase): boolean {
  return c.expected.verdict === "BLOCK" || c.expected.verdict === "NEEDS_DATA";
}
