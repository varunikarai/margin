/**
 * Run the engine on raw change JSON. Pure: the plant data and the clock are
 * passed in, so the panel, the validator and replay all share one path.
 */

import type { Equipment } from "@margin/engine";
import { parseChange } from "./change.ts";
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

