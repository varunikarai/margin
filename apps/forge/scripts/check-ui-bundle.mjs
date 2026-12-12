// Guard for the built Custom UI bundle (static/ui). Forge's default Content Security
// Policy blocks inline <style> tags and every network origin the manifest does not
// list, and Margin lists none (it must stay Runs on Atlassian). A bundle that breaks
// these rules deploys fine and then renders blank or unstyled in Jira, so this check
// fails the lint step instead.
//
// Usage: node scripts/check-ui-bundle.mjs static/ui   (exits 1 on any problem)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Strings that look like URLs but are never fetched: the SVG/XHTML namespaces, React's
// error-decoder links, and the help links inside @forge/bridge's and iframe-resizer's
// console messages. `https://${` is the bridge building a URL for an Atlassian host it
// checks itself (requestJira and friends go through the host frame, not this CSP).
const ALLOWED = [
  "http://www.w3.org/",
  "https://reactjs.org",
  "https://react.dev",
  "https://developer.atlassian.com/",
  "https://go.atlassian.com/",
  "https://iframe-resizer.com/",
  "https://${",
];
const URL_RE = /https?:\/\/[^\s"'`)<>]*/g;
const ABSOLUTE_ASSET_RE = /(?:src|href)="\//;

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else out.push(path);
  }
  return out;
}

/** Problems found in the bundle at `dir`, one sentence each; [] when clean. */
export function checkUiBundle(dir) {
  const problems = [];
  for (const path of files(dir)) {
    if (!/\.(html|js|css)$/.test(path)) continue;
    const name = relative(dir, path);
    const text = readFileSync(path, "utf8");
    if (name === "index.html" && /<style/i.test(text)) problems.push("inline <style> in index.html");
    const urls = (text.match(URL_RE) ?? []).filter((u) => !ALLOWED.some((a) => u.startsWith(a)));
    if (urls.length > 0) problems.push(`${name}: network URL ${urls[0]}${urls.length > 1 ? ` (+${urls.length - 1} more)` : ""}`);
    if (/\.html$/.test(name) && ABSOLUTE_ASSET_RE.test(text)) problems.push(`${name}: absolute asset path (use ./)`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? "static/ui";
  const problems = checkUiBundle(dir);
  for (const p of problems) console.error(p);
  if (problems.length > 0) {
    console.error(`${dir}: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`${dir}: clean`);
}
