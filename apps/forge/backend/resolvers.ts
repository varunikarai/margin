/** Backend for the issue panel. */

import Resolver from "@forge/resolver";
import { checkIssue } from "./check.ts";

const resolver = new Resolver();

resolver.define("getAssessment", async ({ context }) => {
  const key = (context as { extension?: { issue?: { key?: string } } }).extension?.issue?.key;
  if (!key) return { error: "This panel only works on a work item." };
  try {
    return { assessment: await checkIssue(key, "user") };
  } catch (err) {
    console.error(`panel ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    return { error: `The check could not run: ${err instanceof Error ? err.message : String(err)}` };
  }
});

export const handler = resolver.getDefinitions();
