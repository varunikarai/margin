// Offline manifest check: the same full schema and rule validation the Forge
// CLI runs, without needing a Forge login (CI has none unless the
// FORGE_EMAIL / FORGE_API_TOKEN secrets are set; then CI also runs forge lint).
import { readFileSync } from "node:fs";
import { validate } from "@forge/manifest";
import { parse } from "yaml";

const manifest = new URL("../manifest.yml", import.meta.url).pathname;
const result = await validate(false, manifest);

// app.rovo (required from 5 Jan 2027 for apps with rovo:skill or rovo:mcp
// modules) is checked by forge lint, but the schema bundled in the published
// @forge/manifest package (13.10.0 and older) does not list it yet. Skip only
// that one message, and check the block against its documented limits below
// instead, so the offline check still fails on a bad or missing block.
const LAGGING_SCHEMA = "app should NOT have additional property 'rovo'";
const reported = (result.errors ?? []).filter((e) => e.message !== LAGGING_SCHEMA);
const errors = reported.filter((e) => e.level !== "warning");
for (const e of reported) {
  console.log(`${e.level ?? "error"} ${e.line ?? 0}:${e.column ?? 0} ${e.message}`);
}

const doc = parse(readFileSync(manifest, "utf8"));
const rovo = doc.app?.rovo;
const usesRovo = Boolean(doc.modules?.["rovo:skill"] || doc.modules?.["rovo:mcp"]);
const rovoProblems = [];
if (usesRovo) {
  if (!rovo) rovoProblems.push("app.rovo is required when the manifest has rovo:skill or rovo:mcp modules");
  else {
    if (typeof rovo.tag !== "string" || rovo.tag.length === 0 || rovo.tag.length > 8)
      rovoProblems.push("app.rovo.tag must be a string of 1 to 8 characters");
    if (typeof rovo.description !== "string" || rovo.description.length === 0 || rovo.description.length > 100)
      rovoProblems.push("app.rovo.description must be a string of 1 to 100 characters");
    const kw = rovo.keywords;
    if (!Array.isArray(kw) || kw.length === 0 || kw.some((k) => typeof k !== "string" || k.length === 0))
      rovoProblems.push("app.rovo.keywords must be a non-empty list of strings");
    else if (kw.join("").length > 50) rovoProblems.push("app.rovo.keywords must total 50 characters or fewer");
  }
}
for (const p of rovoProblems) console.log(`error 0:0 ${p}`);

const total = errors.length + rovoProblems.length;
if (!result.success && errors.length === 0 && reported.length === (result.errors ?? []).length) {
  console.error("manifest.yml: validation failed with no message");
  process.exit(1);
}
if (total > 0) {
  console.error(`manifest.yml: ${total} error(s)`);
  process.exit(1);
}
console.log("manifest.yml: valid");
