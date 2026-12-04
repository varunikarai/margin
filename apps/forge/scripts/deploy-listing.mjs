// Deploys this code to the production environment of the Marketplace listing
// app, a second Forge app id kept apart from the one in manifest.yml (an app
// submitted for listing can no longer be shared by installation link, and the
// manifest app keeps its link).
//
// The Forge CLI deploys whatever app id manifest.yml names, so this swaps the
// id in place for the deploy and always puts the original file back.
//
//   npm run deploy:listing                     # build + forge deploy -e production
//   npm run deploy:listing -- --approve MAJOR_VERSION_RULE
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const here = new URL("..", import.meta.url).pathname;
const manifestPath = `${here}manifest.yml`;
const listing = JSON.parse(readFileSync(`${here}listing/app.json`, "utf8"));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
if (!UUID.test(listing.appId ?? "")) {
  console.error("listing/app.json has no appId yet: register the listing app first (see listing/README.md)");
  process.exit(1);
}

const original = readFileSync(manifestPath, "utf8");
const idLine = /^(\s*id: ari:cloud:ecosystem::app\/)([0-9a-f-]{36})\s*$/m;
const match = original.match(idLine);
if (!match) {
  console.error("manifest.yml: app id line not found");
  process.exit(1);
}
if (match[2] === listing.appId) {
  console.error("manifest.yml already names the listing app id; refusing so the original is never lost");
  process.exit(1);
}

const graph = readFileSync(`${here}backend/core/graph.ts`, "utf8");
if (!graph.includes(`"${listing.appId}"`)) {
  console.warn(`warning: QUERY_KEYS in backend/core/graph.ts has no keys for ${listing.appId}; the equipment history will say its queries are not registered`);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: here, stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited with ${r.status}`);
}

const restore = () => writeFileSync(manifestPath, original);
process.on("SIGINT", () => {
  restore();
  process.exit(130);
});

let failed = false;
try {
  run("npm", ["run", "build"]);
  writeFileSync(manifestPath, original.replace(idLine, `$1${listing.appId}`));
  console.log(`deploying as the listing app ${listing.appId} to production`);
  run("forge", ["deploy", "--non-interactive", "-e", "production", ...process.argv.slice(2)]);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  failed = true;
} finally {
  restore();
}
process.exit(failed ? 1 : 0);
