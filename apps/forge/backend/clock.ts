/**
 * The daily C4 clock (scheduledTrigger): once a day, as the app, run C4 on
 * every open temporary change of the MOC project and store which ones are
 * overdue in the app property `margin.clock`. The Plant Explorer and the panel
 * read it and show "overdue".
 *
 * The flag is a Jira app property, the store the verdict history already uses:
 * only the app can write it (no person can clear it by editing the item), and
 * it needs no new permission. It is not a verdict record: the run never
 * enters the verdict history and never counts as an approval.
 *
 * The app is installed in Jira and in Confluence, and each installation runs
 * its own scheduled trigger, so the clock can run twice a day. Both write the
 * same property from the same project, so the second run only refreshes it.
 */

import { getJson, putJson } from "./appStore.ts";
import { type ClockRun, clockRun } from "./core/clock.ts";
import { getPlant } from "./plantSource.ts";
import { mocProjectKey, projectItems } from "./project.ts";

export const CLOCK_KEY = "margin.clock";

/** Read the clock now and store what it found. */
export async function runClock(now: Date = new Date()): Promise<ClockRun> {
  const project = await mocProjectKey();
  const plant = await getPlant();
  const { items, truncated } = await projectItems(project, { as: "app", openOnly: true });
  const run = clockRun(project, items, plant, now, truncated);
  await putJson(CLOCK_KEY, run);
  console.log(
    `c4-clock ${project}: ${run.checked} open temporary change${run.checked === 1 ? "" : "s"}, ` +
      `overdue ${run.overdue.map((o) => o.key).join(", ") || "none"}` +
      (run.noEnd.length ? `, no end date ${run.noEnd.map((o) => o.key).join(", ")}` : "") +
      (run.unreadable.length ? `, unreadable ${run.unreadable.map((o) => o.key).join(", ")}` : "") +
      (truncated ? " (project cut short)" : ""),
  );
  return run;
}

/** The last run, or undefined before the first one. */
export async function lastClockRun(): Promise<ClockRun | undefined> {
  return getJson<ClockRun>(CLOCK_KEY);
}

/** scheduledTrigger handler. A failure is logged and rethrown, so Forge reports the run as failed. */
export async function run(): Promise<void> {
  try {
    await runClock();
  } catch (err) {
    console.error(`c4-clock: ${err instanceof Error ? err.stack : String(err)}`);
    throw err;
  }
}
