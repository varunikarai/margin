// Bridge for the differential test: runs the TypeScript engine on a batch of
// cases read from stdin and prints one result per case as JSON on stdout.
// Uses only the engine's public entry point, never a check's internals.
//
// Input:  [{ "id", "change", "plant", "config" }, ...]
// Output: [{ "id", "status", "estimate", "outputs" } | { "id", "rejected": true }, ...]

import { readFileSync } from "node:fs";
import { evaluate } from "../packages/engine/src/index.ts";

const cases = JSON.parse(readFileSync(0, "utf8"));
const out = cases.map(({ id, change, plant, config, checkId = "C2" }) => {
  try {
    const verdict = evaluate(change, plant, config);
    const r = verdict.results.find((x) => x.checkId === checkId);
    if (!r) return { id, missing: true };
    return { id, status: r.status, estimate: r.estimate, outputs: r.outputs };
  } catch (err) {
    if (err && err.name === "EngineInputError") return { id, rejected: true };
    return { id, error: String(err) };
  }
});
process.stdout.write(JSON.stringify(out));
