/**
 * The verdict the gate gives a stored change. Apart from run.ts because it reads
 * proposal.ts, which the browser playground does not bundle.
 */

import type { Equipment } from "@margin/engine";
import { temperatureOrderError } from "./proposal.ts";
import { checkRaw } from "./run.ts";
import { type Assessment, inputProblem } from "./verdict.ts";

/**
 * A stored change whose highest liquid temperature is below the closed-in one
 * (written over REST; the panel save and check_change refuse it) would be read
 * by C6 as no warming and pass the line. Read by key, it is NEEDS_DATA instead,
 * so the Approve gate refuses it with the same message as the panel.
 */
function storedOrderProblem(issueKey: string, raw: unknown, plant: Equipment[], now?: Date): Assessment | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const change = raw as Record<string, unknown>;
  const tag = typeof change["assetTag"] === "string" ? change["assetTag"].trim() : "";
  const order = temperatureOrderError({ ...change, assetTag: tag }, plant);
  return order ? inputProblem(issueKey, tag, order.replace(/\.$/, ""), now) : undefined;
}

/**
 * The verdict the gate gives the stored change, at `now`: the stored-order
 * problem first, then the engine. Records nothing. The gate, the explorer and
 * replay all use it, so a verdict replays as it was given.
 */
export function assessRaw(issueKey: string, raw: unknown, plant: Equipment[], now?: Date): Assessment {
  return storedOrderProblem(issueKey, raw, plant, now) ?? checkRaw(issueKey, raw, plant, now);
}
