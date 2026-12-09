import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isIncident } from "../backend/core/graph.ts";
import { isIncidentItem } from "../src/frontend/next.ts";

// Found by hand on MOC-19…21 (dev 8.15.0): an incident record showed "No plant change recorded"
// and a primary "Propose a change" button. An incident is not a change; the change that answers it
// is its own work item.
describe("an incident's empty panel", () => {
  const cases: { type?: string; summary?: string }[] = [
    { type: "Bug", summary: "Incident 2025-08-14: P-101 tripped on high discharge pressure, E-101 inlet flange weeping" },
    { type: "Incident", summary: "Seal leak" },
    { type: "Task", summary: "P-101: replace impeller 240 mm → 260 mm" },
    { type: "Task", summary: "Fix after the incident on P-101" },
    { type: undefined, summary: undefined },
  ];

  it("calls an item an incident exactly when the equipment history does", () => {
    for (const c of cases) {
      expect(isIncidentItem(c), JSON.stringify(c)).toBe(isIncident({ summary: c.summary, issueType: c.type ? { name: c.type } : undefined } as never));
    }
    expect(isIncidentItem(cases[0]!)).toBe(true);
    expect(isIncidentItem(cases[2]!)).toBe(false);
  });

  it("does not lead with Propose a change on an incident", () => {
    const src = readFileSync(new URL("../src/frontend/margin.tsx", import.meta.url), "utf8");
    const empty = src.slice(src.indexOf("if (!data.assessment) {"));
    expect(empty).toMatch(/incident \?/);
    const branch = empty.slice(empty.indexOf("incident ?"), empty.indexOf(") : ("));
    expect(branch).toContain('header="An incident, not a change"');
    expect(branch).not.toMatch(/appearance="primary"/);
  });
});
