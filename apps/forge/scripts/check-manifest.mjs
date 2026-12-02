// Offline manifest check: the same full schema and rule validation the Forge
// CLI runs, without needing a Forge login (CI has none unless the
// FORGE_EMAIL / FORGE_API_TOKEN secrets are set; then CI also runs forge lint).
import { validate } from "@forge/manifest";

const manifest = new URL("../manifest.yml", import.meta.url).pathname;
const result = await validate(false, manifest);
const errors = (result.errors ?? []).filter((e) => e.level !== "warning");
for (const e of result.errors ?? []) {
  console.log(`${e.level ?? "error"} ${e.line ?? 0}:${e.column ?? 0} ${e.message}`);
}
if (!result.success || errors.length > 0) {
  console.error(`manifest.yml: ${errors.length} error(s)`);
  process.exit(1);
}
console.log("manifest.yml: valid");
