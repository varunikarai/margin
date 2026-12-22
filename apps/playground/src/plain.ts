/**
 * The verdict in one or two plain sentences, for a reader who does not know the
 * check codes. It only restates what the engine decided: the verdict's status
 * and its deciding limit line. It never compares two numbers itself.
 */

import type { Equipment } from "@margin/engine";
import type { Assessment } from "./model.ts";

const KIND: Record<string, string> = {
  exchanger: "heat exchanger",
  vessel: "vessel",
  pump: "pump",
  line: "pipe section",
  psv: "relief valve",
  transmitter: "transmitter",
};

const thing = (tag: string, plant: readonly Equipment[]): string => {
  const kind = KIND[plant.find((e) => e.tag === tag)?.kind ?? ""];
  return kind ? `the ${kind} ${tag}` : tag;
};

const f2 = (x: number) => x.toFixed(2);

/** The limit line the verdict turns on: one that is exceeded, else the first. */
export const deciding = (a: Assessment) => a.limits.find((l) => l.exceeded && !l.carriedBy) ?? a.limits[0];

export function plainWords(a: Assessment, plant: readonly Equipment[]): string {
  if (a.checks.some((c) => c.checkId === "INPUT")) {
    return "Margin can't use these numbers: one is missing or impossible, or nothing has changed. It refuses until that is put right.";
  }
  const l = deciding(a);
  const end =
    a.status === "BLOCK"
      ? "Margin refuses the change."
      : a.status === "NEEDS_DATA"
        ? "Margin can't confirm the change with the data on record, so it refuses until the missing data is added."
        : a.status === "NEEDS_MOC"
          ? "It can go on to a person's review."
          : "The new part matches the design on record, so it can go ahead.";
  // A refusal for another reason must not be explained by a limit that holds.
  if (l && l.unit === "barg" && (a.status !== "BLOCK" || l.exceeded)) {
    const where = thing(l.name.split(" ")[0]!, plant);
    const cause =
      l.checkId === "C6"
        ? "Trapped liquid could warm up and reach"
        : l.checkId === "B7"
          ? "With both changes in place, the pump could push"
          : "The pump could push";
    const reach = l.checkId === "C6" ? `${f2(l.value)} bar in ${where}` : `${f2(l.value)} bar into ${where}`;
    const estimate = a.checks.find((c) => c.checkId === l.checkId)?.estimate ? "By Margin's estimate, " : "";
    // With another change in force, a limit other than the joint one is this change's own.
    const alone = a.together?.length && l.checkId !== "B7" ? "On its own, " : "";
    const lead = `${alone}${alone ? estimate.toLowerCase().replace("margin", "Margin") : estimate}`;
    const first = lead ? `${lead}${cause[0]!.toLowerCase()}${cause.slice(1)}` : cause;
    const relief = l.carriedBy ? ` The relief valve ${l.carriedBy} is sized to carry that.` : "";
    return `${first} ${reach}, which is built for ${f2(l.limit)}.${relief} ${end}`;
  }
  const by = (id: string) => a.checks.some((c) => c.checkId === id && c.status === "BLOCK");
  if (by("C4")) return `The approved time for this temporary change has run out. ${end}`;
  if (by("C3")) return `The alarm, trip and relief settings would act in the wrong order. ${end}`;
  return end;
}
