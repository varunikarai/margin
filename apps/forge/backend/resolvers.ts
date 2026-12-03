/** Backend for the issue panel: show the verdict, and record or edit the proposed change. */

import Resolver from "@forge/resolver";
import { checkRaw } from "./check.ts";
import { ChangeDataError, parseChange } from "./core/change.ts";
import { loadPlant } from "./core/plant.ts";
import { type ProposalInput, buildChange, equipmentOptions, proposalFromChange } from "./core/proposal.ts";
import { readChangeProperty, writeChangeProperty } from "./jira.ts";

const resolver = new Resolver();

function issueKey(context: unknown): string | undefined {
  return (context as { extension?: { issue?: { key?: string } } }).extension?.issue?.key;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Everything the panel needs in one call: the equipment list, the stored change (if any) and its verdict. */
export async function getPanel(key: string) {
  const equipment = equipmentOptions(loadPlant());
  const raw = await readChangeProperty(key, "user");
  if (raw === undefined) return { equipment, proposal: null, assessment: null };
  return { equipment, proposal: proposalFromChange(raw), assessment: checkRaw(key, raw) };
}

/** Validate a proposal, store it on the work item as the user, and return the new verdict. */
export async function saveChange(key: string, proposal: ProposalInput) {
  const raw = buildChange(proposal);
  try {
    parseChange(key, raw);
  } catch (err) {
    if (err instanceof ChangeDataError) return { error: message(err) };
    throw err;
  }
  const assessment = checkRaw(key, raw);
  // An impossible value (e.g. an impeller larger than the casing) is refused, not stored.
  if (assessment.checks.length === 1 && assessment.checks[0]!.checkId === "INPUT") {
    return { error: assessment.checks[0]!.arithmetic[0] ?? assessment.headline };
  }
  await writeChangeProperty(key, raw, "user");
  return { assessment, proposal: proposalFromChange(raw) };
}

resolver.define("getPanel", async ({ context }) => {
  const key = issueKey(context);
  if (!key) return { error: "This panel only works on a work item." };
  try {
    return await getPanel(key);
  } catch (err) {
    console.error(`panel ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The check could not run: ${message(err)}` };
  }
});

resolver.define("saveChange", async ({ payload, context }) => {
  const key = issueKey(context);
  if (!key) return { error: "This panel only works on a work item." };
  try {
    return await saveChange(key, (payload as { proposal?: ProposalInput }).proposal ?? {});
  } catch (err) {
    console.error(`panel save ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The change could not be saved: ${message(err)}` };
  }
});

export const handler = resolver.getDefinitions();
