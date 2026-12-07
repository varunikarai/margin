// Bridge for the C4 and C5 differential tests: like run_engine.mjs, but also
// returns the check's arithmetic and notes, so wording rules the vectors pin
// ("4 days overdue", the warning note) can be compared too. Uses only the
// engine's public entry point.
//
// Input:  [{ "id", "checkId", "change", "plant", "config" }, ...]
// Output: [{ "id", "status", "estimate", "outputs", "textInputs", "arithmetic", "notes" }
//          | { "id", "missing": true } | { "id", "rejected": true, "message" }, ...]

import { readFileSync } from "node:fs";
import { evaluate } from "../packages/engine/src/index.ts";

const cases = JSON.parse(readFileSync(0, "utf8"));
const out = cases.map(({ id, change, plant, config, checkId }) => {
  try {
    const verdict = evaluate(change, plant, config);
    const r = verdict.results.find((x) => x.checkId === checkId);
    if (!r) return { id, missing: true };
    return {
      id,
      status: r.status,
      estimate: r.estimate,
      outputs: r.outputs,
      textInputs: r.textInputs ?? {},
      arithmetic: r.arithmetic,
      notes: r.notes,
    };
  } catch (err) {
    if (err && err.name === "EngineInputError") return { id, rejected: true, message: String(err.message) };
    return { id, error: String(err) };
  }
});
process.stdout.write(JSON.stringify(out));
