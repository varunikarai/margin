// Print the verdict the engine gives each sample change setup seeds, from the
// bundled plant data: the numbers JUDGES.md quotes. Same code as the gate.
// Usage: npm run demo:verdicts --workspace @margin/forge [-- 2026-12-10]
import { parseChange } from "../backend/core/change.ts";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { withApproved } from "../backend/core/together.ts";
import { assess } from "../backend/core/verdict.ts";

// C4 (temporary change past its end) depends on today's date; pass one to pin it.
const now = process.argv[2] ? new Date(`${process.argv[2]}T00:00:00Z`) : new Date();
const plant = loadPlant();
console.log(`engine on the bundled plant, ${now.toISOString().slice(0, 10)}`);
for (const d of DEMO_CHANGES) {
  const a = assess(parseChange(d.slot, d.change), plant, now);
  console.log(`\n${d.slot}  ${d.summary}`);
  console.log(`  ${a.status}, ${a.allowed ? "Approve allowed" : "Approve refused"}: ${a.headline}`);
  // The pair that only fails together: change-8 once change-4 is approved.
  if (d.slot === "change-8") {
    const b = withApproved(a, d.change, DEMO_CHANGES.filter((o) => o.slot === "change-4").map((o) => ({ id: o.slot, change: o.change })), plant).assessment;
    console.log(`  with change-4 approved: ${b.status}, ${b.allowed ? "Approve allowed" : "Approve refused"}: ${b.headline}`);
  }
  for (const c of a.checks) console.log(`  ${c.checkId} ${c.status}${c.estimate ? " (estimate)" : ""}: ${c.arithmetic.at(-1) ?? ""}`);
}
