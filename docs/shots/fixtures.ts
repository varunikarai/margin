/**
 * What each README screenshot shows, built by the real backend functions on the real
 * engine and the demo plant (the same builders the UI tests use), written to
 * fixtures.json for the shots bridge. No number here is typed by hand.
 *
 *   (cd apps/forge && npx vite-node ../../docs/shots/fixtures.ts)
 */
import { writeFileSync } from "node:fs";
import { DEMO_CHANGES } from "../../apps/forge/backend/core/demo.ts";
import { countRows, explorerRow, sortRows, type ExplorerRow } from "../../apps/forge/backend/core/explorer.ts";
import { approvalState, buildRecord, changeHash, hashOf } from "../../apps/forge/backend/core/history.ts";
import { loadPlant } from "../../apps/forge/backend/core/plant.ts";
import { plantMapOrNull } from "../../apps/forge/backend/core/plantMap.ts";
import { diffRegister, droppedValues, liquidRangeSuspects, readRegister, unitSuspects, writeRegister } from "../../apps/forge/backend/core/registerCsv.ts";
import { checkRaw } from "../../apps/forge/backend/core/run.ts";
import { registerCounts, valueDiff } from "../../apps/forge/backend/register.ts";
import { CLOCK, MOC23, MOC26, MOC33, PASS, C1_ONLY } from "../../apps/forge/test/ui-panel-fixtures.ts";

const plant = loadPlant();
const NOW = new Date("2026-12-14T09:30:00Z");
const summary = (slot: string) => DEMO_CHANGES.find((d) => d.slot === slot)!.summary;

type Fixture = { moduleKey: string; issueKey?: string; answers: Record<string, unknown> };
const out: Record<string, Fixture> = {};

/** The test fixtures call every change permanent; the header here reads the change's own type. */
const panel = (name: string, issueKey: string, slot: string, data: { proposal?: object }) => {
  const raw = DEMO_CHANGES.find((d) => d.slot === slot)!.change as { type?: string; expiry?: string };
  const proposal = { ...data.proposal, changeType: raw.type ?? "permanent", ...(raw.expiry ? { expiry: raw.expiry } : {}) };
  const answer = { ...data, proposal };
  out[name] = { moduleKey: "margin-verdict-panel", issueKey, answers: { getPanel: answer, recheck: answer } };
};
panel("panel-block", "MOC-23", "change-1", MOC23());
panel("panel-together", "MOC-33", "change-8", MOC33());
panel("panel-vendor", "MOC-26", "change-4", MOC26());
panel("panel-needs-moc", "MOC-24", "change-2", C1_ONLY());
panel("panel-pass", "MOC-25", "change-3", PASS());
panel("panel-clock", "MOC-27", "change-5", CLOCK());

// The explorer: every seeded change, in the statuses the sample project gives them.
function row(key: string, slot: string, status: string, o: { approved?: boolean; flagged?: boolean; category?: string } = {}): ExplorerRow {
  const raw = DEMO_CHANGES.find((d) => d.slot === slot)!.change;
  const issue = { key, summary: summary(slot), statusName: status, statusCategory: o.category ?? "indeterminate" };
  const assessment = checkRaw(key, raw, plant, NOW);
  const records = o.approved
    ? [buildRecord({ issueKey: key, raw, plant, assessment: checkRaw(key, raw, plant, new Date("2026-11-20T08:00:00Z")), surface: "validator", actor: { accountId: "acc" } })]
    : [];
  return explorerRow(
    issue,
    raw,
    assessment,
    approvalState(records, changeHash(raw), hashOf(plant)),
    o.flagged ? { at: "2026-12-14T09:33:00Z", line: "overdue" } : undefined,
    plantMapOrNull(assessment, plant),
  );
}
const rows = [
  row("MOC-23", "change-1", "Hazard review"),
  row("MOC-24", "change-2", "Technical review"),
  row("MOC-25", "change-3", "Technical review"),
  row("MOC-26", "change-4", "Approved", { approved: true }),
  row("MOC-27", "change-5", "Implemented (PSSR)", { approved: true, flagged: true }),
  row("MOC-28", "change-6", "Technical review"),
  row("MOC-29", "change-7", "Technical review"),
  row("MOC-33", "change-8", "Hazard review"),
];
out["explorer"] = {
  moduleKey: "margin-explorer",
  answers: {
    getExplorer: {
      project: "MOC",
      rows: sortRows(rows),
      counts: countRows(rows),
      warnings: [],
      computedAt: NOW.toISOString(),
      clock: { at: "2026-12-14T09:33:00Z", checked: 1, overdue: 1 },
    },
  },
};

// The register page: the plant in use, and a check of an export with E-101's design
// pressure typed as 145 (psi pasted as barg), as the register's real check reads it.
const csv = writeRegister(plant).replace(/^(E-101,exchanger,[^,\n]*,designPressure,)10(\.0+)?,/m, "$1145,");
const read = readRegister(csv);
out["register"] = {
  moduleKey: "margin-register",
  answers: {
    registerStatus: { source: "bundled", count: plant.length, counts: registerCounts(plant) },
    sampleStatus: { projectKey: "MOC", ours: true, items: DEMO_CHANGES.slice(0, 8).map((d, i) => ({ slot: d.slot, key: `MOC-${23 + i}`, summary: d.summary })) },
    registerCheck: {
      errors: read.errors,
      count: read.items.length,
      diff: diffRegister(plant, read.items),
      suspect: unitSuspects(plant, read.items),
      outOfRange: liquidRangeSuspects(plant, read.items),
      dropped: droppedValues(plant, read.items),
      valueDiff: valueDiff(plant, read.items),
      canImport: false,
    },
    csv,
  },
};

writeFileSync(new URL("./fixtures.json", import.meta.url), JSON.stringify(out, null, 1));
console.log(Object.keys(out).join(", "), "| E-101 edited:", csv.includes("E-101,exchanger") && /designPressure,145,/.test(csv));
