/**
 * Run the engine on raw change JSON. Pure: the plant data and the clock are
 * passed in, so the panel, the validator and replay all share one path.
 */

import type { Equipment } from "@margin/engine";
import { parseChange } from "./change.ts";
import { temperatureOrderError } from "./proposal.ts";
import { type Assessment, assess, inputProblem, isInputError } from "./verdict.ts";

/**
 * Bad input becomes a NEEDS_DATA assessment; anything else (a bug) is rethrown.
 * `plant` is required, so no caller can fall back to the bundled demo plant
 * when the register is in use; `now` defaults to the clock. Replay passes the
 * recorded plant and time.
 */
export function checkRaw(id: string, raw: unknown, plant: Equipment[], now?: Date): Assessment {
  const tag = typeof (raw as { assetTag?: unknown })?.assetTag === "string" ? (raw as { assetTag: string }).assetTag : "?";
  try {
    return assess(parseChange(id, raw), plant, now);
  } catch (err) {
    if (isInputError(err)) return inputProblem(id, tag, err, now);
    throw err;
  }
}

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
