/**
 * C4: temporary-change clock.
 *
 * A temporary change carries an approved end time (`expiry`). At or after it,
 * the change is overdue: BLOCK. With no expiry recorded, NEEDS_DATA. Within
 * the warning window it passes with a note of the days left.
 *
 * The check never reads a clock: the evaluation time comes from
 * EngineConfig.now, which evaluate() always sets. Without it, NEEDS_DATA.
 * Derivation and cases: docs/ENGINEERING-BASIS.md#c4.
 */

import type { Change, Check, CheckResult, EngineConfig, Status, TextInput } from "../contracts.ts";
import { EngineInputError } from "../contracts.ts";

export const C4_ID = "C4";
export const C4_VERSION = "C4-1.1.0";
export const C4_FORMULA = "overdue  ⇔  type = temporary  ∧  now ≥ expiry";

/** Days before expiry when a passing result starts carrying a reminder. Site-configurable later. */
export const C4_WARNING_DAYS = 7;

const DAY_MS = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** ISO 8601 extended format with a time (the RFC 3339 profile); the offset is optional. */
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

const CITATIONS = [
  "OSHA 29 CFR 1910.119(l)(2)(iv) necessary time period for the change",
  "OISD-GDN-178 Guidelines on Management of Change",
];

/**
 * Parse an expiry. A date without a time means the end of that day (UTC, the
 * default site time zone): 2026-12-10 → 2026-12-10T23:59:59.999Z. A time with
 * no offset is read in UTC too, never in the server's own time zone.
 *
 * Only ISO 8601 (extended format) is accepted. JavaScript's Date parser would
 * also take "12/10/2026" and read it US-style as 10 December, at the start of
 * the day in the server's time zone: a change meant to end on 12 October would
 * then pass while overdue.
 */
export function parseExpiry(expiry: string): Date {
  const s = expiry.trim();
  const fail = (why: string) => new EngineInputError(`expiry is not ${why}: ${JSON.stringify(expiry)}`);
  let day: string;
  let d: Date;
  if (DATE_ONLY.test(s)) {
    day = s;
    d = new Date(`${s}T23:59:59.999Z`);
  } else {
    const m = DATE_TIME.exec(s);
    if (!m) throw fail("a valid ISO 8601 time");
    day = m[1]!;
    const [hh, mm, ss] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
    if (hh > 23 || mm > 59 || ss > 59) throw fail("a valid ISO 8601 time");
    d = new Date(m[5] ? s.replace(" ", "T") : `${s.replace(" ", "T")}Z`);
  }
  if (Number.isNaN(d.getTime())) throw fail("a valid ISO 8601 time");
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw fail("a real calendar date");
  return d;
}

function result(
  status: Status,
  arithmetic: string[],
  notes: string[],
  textInputs: Record<string, TextInput> = {},
  outputs: CheckResult["outputs"] = {},
): CheckResult {
  return {
    checkId: C4_ID,
    status,
    inputs: {},
    textInputs,
    outputs,
    formula: C4_FORMULA,
    formulaVersion: C4_VERSION,
    arithmetic,
    estimate: false,
    citations: CITATIONS,
    notes,
  };
}

export const C4: Check = {
  id: C4_ID,
  version: C4_VERSION,
  title: "Temporary-change clock",

  appliesTo(change: Change) {
    return change.type === "temporary";
  },

  run(change: Change, _plant, config: EngineConfig): CheckResult {
    const tag = change.assetTag;
    if (change.expiry === undefined || change.expiry.trim() === "") {
      return result(
        "NEEDS_DATA",
        [`${tag}: temporary change with no expiry on record.`],
        ["A temporary change must state when it ends. Add the approved end date and re-run."],
      );
    }
    // The inputs as read: the expiry as entered (with the instant it means, once
    // parsed) and the evaluation time.
    const textInputs: Record<string, TextInput> = { expiry: { value: change.expiry.trim(), source: "USER" } };
    if (config.now === undefined) {
      return result(
        "NEEDS_DATA",
        [`${tag}: no evaluation time was given, so the clock cannot be read.`],
        ["Call the engine through evaluate(), which sets the evaluation time."],
        textInputs,
      );
    }
    const now = new Date(config.now);
    if (Number.isNaN(now.getTime())) throw new EngineInputError(`now is not a valid time: ${String(config.now)}`);
    const expiry = parseExpiry(change.expiry);
    textInputs["expiry"]!.ref = `read as ${expiry.toISOString()}`;
    textInputs["now"] = { value: now.toISOString(), ref: "evaluation time" };
    const msLeft = expiry.getTime() - now.getTime();
    const base = `expiry ${expiry.toISOString()}, evaluated at ${now.toISOString()}`;

    // The outputs are the whole-day counts the text gives, so the two always agree.
    if (msLeft <= 0) {
      const overdue = Math.max(1, Math.ceil(-msLeft / DAY_MS));
      return result(
        "BLOCK",
        [`${tag}: ${base} → now ≥ expiry, ${overdue} day${overdue === 1 ? "" : "s"} overdue.`],
        ["Remove the temporary change, or extend it through a new MOC review."],
        textInputs,
        { daysOverdue: { value: overdue, unit: "d" } },
      );
    }
    const left = Math.floor(msLeft / DAY_MS);
    const arithmetic = [`${tag}: ${base} → within the approved period, ${left} day${left === 1 ? "" : "s"} left.`];
    const notes = msLeft <= C4_WARNING_DAYS * DAY_MS ? [`${left} day${left === 1 ? "" : "s"} left: plan the removal or an extension review.`] : [];
    return result("PASS", arithmetic, notes, textInputs, { daysLeft: { value: left, unit: "d" } });
  },
};
