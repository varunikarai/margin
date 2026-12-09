/**
 * Runs of identical verdicts in the history, grouped for the panel. Pure, no
 * Forge imports, so it is unit tested and the panel only lays it out.
 *
 * Nothing is dropped: a group keeps every row, and the panel lists them all
 * under "Details", each with its own hashes and Replay. Two rows are in one
 * run only when they are next to each other (newest first) and the engine
 * gave the same answer on the same input: same status, approval, headline,
 * change, plant data, engine and formulas. Who ran them and from where may
 * differ; the group says how many people and which surfaces.
 */

export interface GroupableRow {
  id: string;
  at: string;
  surface: string;
  accountId?: string;
  status: string;
  allowed: boolean;
  headline: string;
  changeHash: string;
  plantHash: string;
  engineVersion: string;
  formulas: string;
}

export interface HistoryGroup<R extends GroupableRow> {
  /** Newest first, as in the history. */
  rows: R[];
}

const sameRun = (a: GroupableRow, b: GroupableRow) =>
  a.status === b.status &&
  a.allowed === b.allowed &&
  a.headline === b.headline &&
  a.changeHash === b.changeHash &&
  a.plantHash === b.plantHash &&
  a.engineVersion === b.engineVersion &&
  a.formulas === b.formulas;

/** Consecutive rows with the same result, in history order. */
export function groupRuns<R extends GroupableRow>(rows: R[]): HistoryGroup<R>[] {
  const groups: HistoryGroup<R>[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && sameRun(last.rows[0]!, r)) last.rows.push(r);
    else groups.push({ rows: [r] });
  }
  return groups;
}

/** "2026-12-05 10:52–19:20 UTC", or both dates when the run crosses midnight. */
export function groupSpan(g: HistoryGroup<GroupableRow>): string {
  const newest = g.rows[0]!.at;
  const oldest = g.rows[g.rows.length - 1]!.at;
  const day = (s: string) => s.slice(0, 10);
  const time = (s: string) => s.slice(11, 16);
  if (day(oldest) === day(newest) && time(oldest) === time(newest)) return `${day(oldest)} ${time(oldest)} UTC`;
  return day(oldest) === day(newest)
    ? `${day(oldest)} ${time(oldest)}–${time(newest)} UTC`
    : `${day(oldest)} ${time(oldest)} UTC – ${day(newest)} ${time(newest)} UTC`;
}

/** "by 2 people", "by 1 person and the app", "by the app". */
export function groupBy(g: HistoryGroup<GroupableRow>): string {
  const people = new Set(g.rows.map((r) => r.accountId).filter((a): a is string => !!a)).size;
  const app = g.rows.some((r) => !r.accountId);
  const who = people ? `${people} ${people === 1 ? "person" : "people"}` : "";
  return `by ${[who, app ? "the app" : ""].filter(Boolean).join(" and ")}`;
}

/** Where the runs came from, most first: [["Rovo / MCP check", 5], ["Workflow transition refused", 1]]. */
export function groupSurfaces(g: HistoryGroup<GroupableRow>, name: (r: GroupableRow) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of g.rows) counts.set(name(r), (counts.get(name(r)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
