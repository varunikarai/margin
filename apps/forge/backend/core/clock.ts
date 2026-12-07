/**
 * The daily C4 clock, as pure functions: run C4 on every open temporary change
 * of the MOC project and list the overdue ones.
 *
 * C4's rule is the engine's (packages/engine/src/checks/c4-clock.ts); this
 * module only runs it through checkRaw at the time it is given and reads C4's
 * line. The result is a flag for the Explorer and the panel, never a verdict
 * record: it is not an approval and it does not enter the verdict history.
 */

import type { Equipment } from "@margin/engine";
import { type ExplorerIssue, changeTypeOf, clockLine } from "./explorer.ts";
import { checkRaw } from "./run.ts";
import type { Assessment } from "./verdict.ts";

export interface ClockEntry {
  key: string;
  tag: string;
  expiry: string | null;
  /** C4's own arithmetic line, e.g. "E-101: ... 4 days overdue." */
  line: string;
}

/** One run of the clock, as stored in the app property `margin.clock`. */
export interface ClockRun {
  /** ISO instant the clock was read. */
  at: string;
  project: string;
  /** Open temporary changes C4 ran on. */
  checked: number;
  /** C4 BLOCK: past the approved end. */
  overdue: ClockEntry[];
  /** C4 NEEDS_DATA: no approved end on record. */
  noEnd: ClockEntry[];
  /** Changes C4 could not run on (the change itself is unreadable). */
  unreadable: { key: string; reason: string }[];
  /** The project had more open items than one run reads. */
  truncated: boolean;
}

export interface ClockItem {
  issue: ExplorerIssue;
  raw: unknown;
}

export function clockRun(project: string, items: ClockItem[], plant: Equipment[], now: Date, truncated = false): ClockRun {
  const run: ClockRun = { at: now.toISOString(), project, checked: 0, overdue: [], noEnd: [], unreadable: [], truncated };
  for (const { issue, raw } of items) {
    if (issue.statusCategory === "done" || changeTypeOf(raw) !== "temporary") continue;
    run.checked++;
    // One change the engine cannot compute (a value near 1e308 overflows to Infinity)
    // is listed as unreadable; it must not stop the clock for every other item.
    let a: Assessment;
    try {
      a = checkRaw(issue.key, raw, plant, now);
    } catch (err) {
      run.unreadable.push({ key: issue.key, reason: `${issue.key}: the check could not run: ${err instanceof Error ? err.message : String(err)}` });
      continue;
    }
    const c4 = clockLine(a);
    if (!c4) {
      run.unreadable.push({ key: issue.key, reason: a.headline });
      continue;
    }
    const entry: ClockEntry = {
      key: issue.key,
      tag: a.assetTag,
      expiry: typeof (raw as { expiry?: unknown }).expiry === "string" ? (raw as { expiry: string }).expiry : null,
      line: c4.arithmetic[0] ?? "",
    };
    if (c4.status === "BLOCK") run.overdue.push(entry);
    else if (c4.status === "NEEDS_DATA") run.noEnd.push(entry);
  }
  return run;
}

/** What the last run said about one work item, if it flagged it overdue. */
export function overdueFlag(run: ClockRun | undefined, key: string): { at: string; line: string } | undefined {
  const e = run?.overdue.find((o) => o.key === key);
  return e && run ? { at: run.at, line: e.line } : undefined;
}
