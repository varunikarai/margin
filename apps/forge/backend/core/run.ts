/**
 * Run the engine on raw change JSON. Pure: the plant data and the clock are
 * passed in, so the panel, the validator and replay all share one path.
 */

import type { Equipment } from "@margin/engine";
import { parseChange } from "./change.ts";
import { loadPlant } from "./plant.ts";
import { type Assessment, assess, inputProblem, isInputError } from "./verdict.ts";

/**
 * Bad input becomes a NEEDS_DATA assessment; anything else (a bug) is rethrown.
 * `plant` and `now` default to today's plant data and clock; replay passes the
 * recorded ones.
 */
export function checkRaw(id: string, raw: unknown, plant: Equipment[] = loadPlant(), now?: Date): Assessment {
  const tag = typeof (raw as { assetTag?: unknown })?.assetTag === "string" ? (raw as { assetTag: string }).assetTag : "?";
  try {
    return assess(parseChange(id, raw), plant, now);
  } catch (err) {
    if (isInputError(err)) return inputProblem(id, tag, err, now);
    throw err;
  }
}
