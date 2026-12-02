/**
 * One entry point for every surface (validator, panel, Rovo action, MCP tool):
 * read the change, run the engine, return an Assessment. Bad input becomes a
 * NEEDS_DATA assessment; a Jira outage or a bug is rethrown so each caller can
 * fail closed in its own way.
 */

import { parseChange } from "./core/change.ts";
import { loadPlant } from "./core/plant.ts";
import { type Assessment, assess, inputProblem, isInputError } from "./core/verdict.ts";
import { type Actor, readChangeProperty } from "./jira.ts";

export async function checkIssue(issueKey: string, actor: Actor): Promise<Assessment> {
  const raw = await readChangeProperty(issueKey, actor);
  return checkRaw(issueKey, raw);
}

/** Run the engine on raw change JSON (from a property, or built from action inputs). */
export function checkRaw(id: string, raw: unknown): Assessment {
  const tag = typeof (raw as { assetTag?: unknown })?.assetTag === "string" ? (raw as { assetTag: string }).assetTag : "?";
  try {
    return assess(parseChange(id, raw), loadPlant());
  } catch (err) {
    if (isInputError(err)) return inputProblem(id, tag, err);
    throw err;
  }
}
