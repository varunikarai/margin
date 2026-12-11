// Bridge for the B7 differential test: runs the engine's public evaluateJoint()
// on a batch of cases.
//
// Input:  [{ "id", "change", "openChanges", "plant", "config" }, ...]
// Output: [{ "id", "status", "pathTags", "contributing", "conflicts",
//            "runs": [{ "assetTag", "checkId", "status", "alone", "outputs" }] }
//          | { "id", "rejected": true, "message" }, ...]

import { readFileSync } from "node:fs";
import { evaluateJoint } from "../packages/engine/src/index.ts";

const cases = JSON.parse(readFileSync(0, "utf8"));
const out = cases.map(({ id, change, openChanges, plant, config }) => {
  try {
    const j = evaluateJoint(change, openChanges, plant, config);
    return {
      id,
      status: j.status,
      pathTags: j.pathTags,
      contributing: j.contributing,
      conflicts: j.conflicts.length,
      runs: j.runs.map((r) => ({
        assetTag: r.assetTag,
        checkId: r.result.checkId,
        status: r.result.status,
        alone: r.alone,
        outputs: r.result.outputs,
      })),
    };
  } catch (err) {
    if (err && err.name === "EngineInputError") return { id, rejected: true, message: String(err.message) };
    return { id, error: String(err) };
  }
});
process.stdout.write(JSON.stringify(out));
