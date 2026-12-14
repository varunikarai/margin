/**
 * The path from a refused verdict to a re-check: which button leads, which
 * form field the check is waiting for, and what changed after a save. Pure,
 * no Forge imports, so it is unit tested. Every rule reads the engine's own
 * output (status, check id, arithmetic); nothing here decides a verdict.
 */

import { approvalText, type Status } from "./look";

export interface CheckOutput {
  checkId: string;
  status: Status;
  estimate: boolean;
  arithmetic: string[];
}

export interface VerdictOutput {
  status: Status;
  allowed: boolean;
  checks: CheckOutput[];
}

/** The main button under the verdict: what the person should do next with the change itself. */
export function editAction(a: VerdictOutput): { label: string; primary: boolean } {
  if (a.status !== "NEEDS_DATA") return { label: "Edit change", primary: false };
  if (a.checks.some((c) => c.checkId === "INPUT" || c.checkId === "UNITS")) return { label: "Correct the change", primary: true };
  return { label: "Add the missing data", primary: true };
}

/**
 * The form fields the check is waiting for, from C2's own arithmetic when it
 * returned NEEDS_DATA. Its estimate sits too close to the limit and the vendor
 * curve is required: the vendor shutoff head. Or the relief valve is listed for
 * this case but the pump's flow with the change in is not given: that flow.
 */
export function neededFields(a: VerdictOutput | null | undefined): string[] {
  if (!a) return [];
  const c2 = a.checks.find((c) => c.checkId === "C2");
  if (!c2 || c2.status !== "NEEDS_DATA") return [];
  const needed: string[] = [];
  if (c2.estimate && c2.arithmetic.some((s) => s.includes("vendor curve required"))) needed.push("shutoffHeadM");
  if (c2.arithmetic.some((s) => s.includes("flow at relieving pressure with this change in is not given"))) needed.push("flowAtRelievingPressureM3h");
  return needed;
}

/** What the form says under a field the check is waiting for. */
export const NEEDED_TEXT: Record<string, string> = {
  shutoffHeadM: "The check is waiting for this: the shutoff head read from the vendor's curve for the new impeller.",
  flowAtRelievingPressureM3h: "The check is waiting for this: the pump's flow at the relieving pressure, read from the vendor's curve with this change in.",
};

/** The helper under the vendor shutoff head: the value on record belongs to the impeller on record (the engine scales from that pair). */
export function shutoffHeadHelper(current: Record<string, string>): string | undefined {
  const h = current["shutoffHeadM"];
  if (!h) return undefined;
  const d = current["impellerDiameterMm"];
  return d ? `On record now: ${h}, for the ${d} impeller on record` : `On record now: ${h}`;
}

/** The line shown after "Save and check": the verdict before and after, in the panel's words. */
export function savedNote(before: { status: Status } | null | undefined, after: { status: Status; allowed: boolean }): string {
  const now = `${after.status}, ${approvalText(after.allowed)}`;
  if (!before) return `Saved and checked: ${now}.`;
  if (before.status === after.status) return `Saved and checked again: still ${now}.`;
  return `Saved and checked again: ${before.status} → ${now}.`;
}

/**
 * Whether a work item records an incident rather than a change: the same rule the equipment
 * history uses (isIncident in backend/core/graph.ts), an incident type or a summary that opens
 * with "Incident". Its empty panel then does not offer "Propose a change" first.
 */
export function isIncidentItem(i: { type?: string; summary?: string }): boolean {
  return /incident/i.test(i.type ?? "") || /^\s*incident\b/i.test(i.summary ?? "");
}
