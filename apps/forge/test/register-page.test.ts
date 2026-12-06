/**
 * Words on the register admin page that a judge's admin reads, checked on the
 * source (the view is UI Kit, rendered by Jira, not here).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../src/frontend/register.tsx", import.meta.url), "utf8");

describe("the register page", () => {
  // Found by hand on dev: Jira prints the page title, and the page printed it again.
  it("does not print the page title a second time", () => {
    expect(src).not.toMatch(/<Heading size="large">/);
  });

  // An admin on a site cannot set an environment variable or redeploy: the page says why Import is off
  // instead of telling them to.
  it("says plainly why Import is off, with no deploy setting to change", () => {
    expect(src).toContain("This install reads the bundled demo plant, so Import is off; Check shows what an import would change.");
    expect(src).not.toMatch(/MARGIN_PLANT_SOURCE/);
    expect(src).not.toMatch(/redeploy/);
  });
});
