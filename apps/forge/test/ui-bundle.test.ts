/**
 * The Custom UI bundle guard: no inline <style>, no network URL, no absolute asset path.
 * Forge's default CSP blocks inline styles and egress, so a bundle that breaks these rules
 * renders blank or unstyled in Jira.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: plain .mjs script, no type declarations
import { checkUiBundle } from "../scripts/check-ui-bundle.mjs";

const CLEAN_HTML =
  '<!doctype html><html><head><script type="module" src="./assets/index.js"></script>' +
  '<link rel="stylesheet" href="./assets/index.css"></head><body><div id="root"></div></body></html>';

function bundle(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ui-bundle-"));
  mkdirSync(join(dir, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

describe("checkUiBundle", () => {
  it("passes a clean bundle", () => {
    const dir = bundle({
      "index.html": CLEAN_HTML,
      "assets/index.js": 'const ns="http://www.w3.org/2000/svg";const e="https://react.dev/errors/1";',
      "assets/index.css": "body{color:#000}",
    });
    expect(checkUiBundle(dir)).toEqual([]);
  });

  it("flags an inline <style> in index.html", () => {
    const dir = bundle({ "index.html": CLEAN_HTML.replace("</head>", "<style>body{}</style></head>") });
    expect(checkUiBundle(dir)).toEqual(["inline <style> in index.html"]);
  });

  it("flags a network URL in a script, naming the file", () => {
    const dir = bundle({
      "index.html": CLEAN_HTML,
      "assets/index.js": 'fetch("https://fonts.googleapis.com/css2?family=IBM+Plex+Sans")',
    });
    const problems = checkUiBundle(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("assets/index.js");
  });

  it("flags an absolute asset path", () => {
    const dir = bundle({ "index.html": CLEAN_HTML.replace('src="./assets/index.js"', 'src="/assets/index.js"') });
    expect(checkUiBundle(dir)).toHaveLength(1);
  });
});
