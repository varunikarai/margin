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

  // Design pass 2026-12-09: Check was greyed out while the box was empty, with nothing to say why
  // (ADS: don't disable a submit button). It stays enabled and says what to paste.
  it("keeps Check enabled on an empty box and says to paste a register first", () => {
    const check = src.slice(src.indexOf('appearance="primary" isLoading={busy === "check"}'), src.indexOf("Check\n"));
    expect(check).not.toMatch(/isDisabled/);
    const handler = src.slice(src.indexOf("const check = async"), src.indexOf("const doImport"));
    expect(handler.indexOf("if (!csv.trim())")).toBeGreaterThan(-1);
    expect(handler.indexOf("if (!csv.trim())")).toBeLessThan(handler.indexOf('invoke("registerCheck"'));
    expect(src).toContain("Paste a register first: CSV with the columns tag, kind, name, field, value, unit, source, ref");
  });
});
