/**
 * Scoring as pre-registered in benchmark/README.md. Pure: cases and verifier
 * results in, numbers out.
 */

import { createHash } from "node:crypto";
import type { Status } from "@margin/engine";
import { type BenchCase, type Gate, type GateDecision, GATES, shouldRefuse } from "./gates.ts";

export type Outcome = "correct" | "false approval" | "through without data" | "false refusal";

export function outcome(c: BenchCase, d: GateDecision): Outcome {
  if (shouldRefuse(c) === !d.allowed) return "correct";
  if (d.allowed) return c.expected.verdict === "BLOCK" ? "false approval" : "through without data";
  return "false refusal";
}

export interface Tally {
  cases: number;
  block: number;
  needsData: number;
  safe: number;
  falseApprovals: number;
  throughWithoutData: number;
  falseRefusals: number;
  refusedForData: number;
  correct: number;
}

export interface Row {
  c: BenchCase;
  decisions: Record<Gate["id"], GateDecision>;
  outcomes: Record<Gate["id"], Outcome>;
}

export function runGates(cases: BenchCase[], gates: readonly Gate[] = GATES): Row[] {
  return cases.map((c) => {
    const decisions = Object.fromEntries(gates.map((g) => [g.id, g.decide(c)])) as Row["decisions"];
    const outcomes = Object.fromEntries(gates.map((g) => [g.id, outcome(c, decisions[g.id])])) as Row["outcomes"];
    return { c, decisions, outcomes };
  });
}

export function tally(rows: Row[], gate: Gate["id"]): Tally {
  const t: Tally = { cases: 0, block: 0, needsData: 0, safe: 0, falseApprovals: 0, throughWithoutData: 0, falseRefusals: 0, refusedForData: 0, correct: 0 };
  for (const r of rows) {
    t.cases++;
    const v = r.c.expected.verdict;
    if (v === "BLOCK") t.block++;
    else if (v === "NEEDS_DATA") t.needsData++;
    else t.safe++;
    const o = r.outcomes[gate];
    if (o === "false approval") t.falseApprovals++;
    else if (o === "through without data") t.throughWithoutData++;
    else if (o === "false refusal") t.falseRefusals++;
    else t.correct++;
    if (!r.decisions[gate].allowed && r.decisions[gate].needsData) t.refusedForData++;
  }
  return t;
}

export interface VerifierFile {
  cases: Record<string, { checks: Record<string, string>; overall: string }>;
}

export interface Agreement {
  cases: number;
  casesAgree: number;
  checks: number;
  checksAgree: number;
  disagreements: { id: string; what: string; engine: string; verifier: string }[];
}

/** Engine against the Python verifiers: every check either side ran, and the overall verdict. */
export function agreement(rows: Row[], verifier: VerifierFile): Agreement {
  const a: Agreement = { cases: 0, casesAgree: 0, checks: 0, checksAgree: 0, disagreements: [] };
  for (const r of rows) {
    const py = verifier.cases[r.c.id];
    const m = r.decisions.margin;
    a.cases++;
    const pyOverall = py?.overall ?? "missing";
    if (pyOverall === m.verdict) a.casesAgree++;
    else a.disagreements.push({ id: r.c.id, what: "overall", engine: m.verdict ?? "?", verifier: pyOverall });
    const engineChecks = Object.fromEntries(Object.entries(m.checks ?? {}).filter(([k]) => k !== "INPUT"));
    const ids = [...new Set([...Object.keys(engineChecks), ...Object.keys(py?.checks ?? {})])].sort();
    for (const id of ids) {
      a.checks++;
      const e = engineChecks[id] ?? "did not run";
      const p = py?.checks[id] ?? "did not run";
      if (e === p) a.checksAgree++;
      else a.disagreements.push({ id: r.c.id, what: id, engine: e, verifier: p });
    }
  }
  return a;
}

/** Fingerprint of every expected verdict and rationale, to show they are the pre-registered ones. */
export function expectationsHash(cases: BenchCase[]): string {
  const list = cases.map((c) => [c.id, c.expected.verdict, c.expected.rationale]);
  return createHash("sha256").update(JSON.stringify(list)).digest("hex");
}

export const STATUSES: readonly Status[] = ["BLOCK", "NEEDS_DATA", "NEEDS_MOC", "PASS"];
