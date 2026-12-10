/**
 * C4: temporary-change clock.
 *
 * A temporary change carries an approved end time (`expiry`). At or after it,
 * the change is overdue: BLOCK. With no expiry recorded, NEEDS_DATA. Within
 * the warning window it passes with a note of the days left.
 *
 * The check never reads a clock: the evaluation time comes from
 * EngineConfig.now, which evaluate() always sets. Without it, NEEDS_DATA; with
 * no UTC offset in it, NEEDS_DATA too (it names no instant). A date-only expiry
 * ends at local midnight at EngineConfig.siteUtcOffset, or at UTC+14:00 when
 * no site offset is set. Derivation and cases: docs/ENGINEERING-BASIS.md#c4.
 */

import type { Change, Check, CheckResult, EngineConfig, Status, TextInput } from "../contracts.ts";
import { EngineInputError } from "../contracts.ts";
import { EARLIEST_UTC_OFFSET, isRealDate, parseInstant, readIsoTime, siteOffsetMinutes } from "../time.ts";

export const C4_ID = "C4";
export const C4_VERSION = "C4-1.2.0";
export const C4_FORMULA = "overdue  ⇔  type = temporary  ∧  now ≥ expiry";

/** Days before expiry when a passing result starts carrying a reminder. Site-configurable later. */
export const C4_WARNING_DAYS = 7;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const CITATIONS = [
  "OSHA 29 CFR 1910.119(l)(2)(iv) necessary time period for the change",
  "OISD-GDN-178 Guidelines on Management of Change",
];

/**
 * Parse an expiry. A date without a time means the end of that day at the
 * site's UTC offset: 2026-12-10 at +05:30 → 2026-12-10T18:29:59.999Z. A time
 * with no offset is read at the site's offset too, never in the server's own
 * time zone. With no site offset given, both are read at UTC+14:00, the
 * earliest the date ends anywhere, so the clock never runs late.
 *
 * Only ISO 8601 (extended format) is accepted. JavaScript's Date parser would
 * also take "12/10/2026" and read it US-style as 10 December, at the start of
 * the day in the server's time zone: a change meant to end on 12 October would
 * then pass while overdue.
 */
export function parseExpiry(expiry: string, siteUtcOffset: string = EARLIEST_UTC_OFFSET): Date {
  const s = expiry.trim();
  const fail = (why: string) => new EngineInputError(`expiry is not ${why}: ${JSON.stringify(expiry)}`);
  const site = siteOffsetMinutes(siteUtcOffset);
  if (site === undefined) throw new EngineInputError(`site UTC offset is not ±HH:MM between -12:00 and +14:00: ${JSON.stringify(siteUtcOffset)}`);
  let d: Date;
  if (DATE_ONLY.test(s)) {
    if (!isRealDate(s)) throw fail("a real calendar date");
    // Local midnight starting the next day, less one millisecond.
    d = new Date(new Date(`${s}T00:00:00Z`).getTime() + DAY_MS - site * MINUTE_MS - 1);
  } else {
    const t = readIsoTime(s);
    if (!t) throw fail("a valid ISO 8601 time");
    d = t.offset !== undefined ? new Date(t.text) : new Date(new Date(`${t.text}Z`).getTime() - site * MINUTE_MS);
  }
  if (Number.isNaN(d.getTime())) throw fail("a valid ISO 8601 time");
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
    const site = config.siteUtcOffset;
    if (site !== undefined) textInputs["siteUtcOffset"] = { value: site, ref: "site UTC offset" };
    if (site !== undefined && siteOffsetMinutes(site) === undefined) {
      return result(
        "NEEDS_DATA",
        [`${tag}: the site UTC offset ${JSON.stringify(site)} cannot be read, so the end of the approved day is not known.`],
        ["Give the site UTC offset as ±HH:MM between -12:00 and +14:00 (India is +05:30), or leave it unset."],
        textInputs,
      );
    }
    const now = parseInstant(config.now);
    if (now === undefined) {
      return result(
        "NEEDS_DATA",
        [`${tag}: the evaluation time ${JSON.stringify(config.now)} has no UTC offset, so it names no instant.`],
        ["Give the evaluation time with its offset (Z or ±HH:MM), or call the engine through evaluate()."],
        textInputs,
      );
    }
    const expiry = parseExpiry(change.expiry, site);
    textInputs["expiry"]!.ref = `read as ${expiry.toISOString()}`;
    textInputs["now"] = { value: now.toISOString(), ref: "evaluation time" };
    const msLeft = expiry.getTime() - now.getTime();
    const entered = change.expiry.trim();
    // Say which offset placed the end when the expiry itself carries none.
    const what = DATE_ONLY.test(entered) ? `end of ${entered}` : entered;
    const readAt = readIsoTime(entered)?.offset !== undefined
      ? ""
      : site !== undefined
        ? ` (${what} at the site UTC offset ${site})`
        : ` (${what} at UTC${EARLIEST_UTC_OFFSET}, the earliest anywhere: no site UTC offset set)`;
    const base = `expiry ${expiry.toISOString()}${readAt}, evaluated at ${now.toISOString()}`;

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
