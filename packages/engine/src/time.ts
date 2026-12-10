/**
 * Reading times without the server's time zone.
 *
 * JavaScript's Date parser reads a time with no offset ("2026-12-11T03:00") in
 * the time zone of the machine it runs on, and takes non-ISO text
 * ("12/10/2026") US-style. Neither may decide a verdict, so the engine reads
 * times only through these functions. Basis: docs/ENGINEERING-BASIS.md#c4.
 */

import { EngineInputError } from "./contracts.ts";

/** ISO 8601 extended format with a time (the RFC 3339 profile); the offset is optional here. */
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const SITE_OFFSET = /^([+-])(\d{2}):(\d{2})$/;

/** The earliest local time anywhere (Kiribati, UTC+14:00): used when no site offset is set. */
export const EARLIEST_UTC_OFFSET = "+14:00";

export interface IsoTime {
  /** The calendar date, YYYY-MM-DD. */
  day: string;
  /** The text with a space separator replaced by "T". */
  text: string;
  /** The offset as written ("Z", "+05:30"), or undefined when there is none. */
  offset: string | undefined;
}

/** True when `day` (YYYY-MM-DD) is a real calendar date. */
export function isRealDate(day: string): boolean {
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Split an ISO 8601 date-time, or return undefined if it is not one (or not a real time). */
export function readIsoTime(s: string): IsoTime | undefined {
  const m = DATE_TIME.exec(s);
  if (!m) return undefined;
  const [hh, mm, ss] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
  if (hh > 23 || mm > 59 || ss > 59 || !isRealDate(m[1]!)) return undefined;
  return { day: m[1]!, text: s.replace(" ", "T"), offset: m[5] };
}

/**
 * An evaluation time: ISO 8601 with a UTC offset. Returns undefined when the
 * text is a valid ISO 8601 time with no offset, since it then names no
 * instant. Throws EngineInputError when it is not ISO 8601 at all.
 */
export function parseInstant(text: string, what = "now"): Date | undefined {
  const t = readIsoTime(text.trim());
  if (!t) throw new EngineInputError(`${what} is not a valid ISO 8601 time: ${JSON.stringify(text)}`);
  if (t.offset === undefined) return undefined;
  const d = new Date(t.text);
  if (Number.isNaN(d.getTime())) throw new EngineInputError(`${what} is not a valid ISO 8601 time: ${JSON.stringify(text)}`);
  return d;
}

/**
 * A site's UTC offset, "±HH:MM" between -12:00 and +14:00, in minutes east of
 * UTC. Undefined when it cannot be read. "-00:00" is refused: RFC 3339 uses it
 * for "offset unknown".
 */
export function siteOffsetMinutes(offset: string): number | undefined {
  const m = SITE_OFFSET.exec(offset);
  if (!m || offset === "-00:00") return undefined;
  const [h, min] = [Number(m[2]), Number(m[3])];
  if (min > 59) return undefined;
  const total = (m[1] === "-" ? -1 : 1) * (h * 60 + min);
  return total >= -12 * 60 && total <= 14 * 60 ? total : undefined;
}
