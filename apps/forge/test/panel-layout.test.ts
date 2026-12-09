/**
 * Layout rules for the Margin panel that a reader feels in the first seconds,
 * checked on the source (the view is UI Kit, rendered by Jira, not here).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../src/frontend/margin.tsx", import.meta.url), "utf8");
const verdict = src.slice(src.indexOf("const Verdict = ("), src.indexOf("const ReplayAnswer"));

describe("the verdict comes first", () => {
  // Found by hand on MOC-17: the C4 clock flag and the "edited after approval" notice sat
  // above the verdict, so the first thing an approver read was two red boxes of detail.
  it("draws the status and Next before the clock flag and the approval notice", () => {
    const status = verdict.indexOf("<StatusLozenge status={a.status} />");
    const next = verdict.indexOf("{data.next}");
    expect(status).toBeGreaterThan(-1);
    expect(next).toBeGreaterThan(status);
    expect(verdict.indexOf("{data.clock && clock ?")).toBeGreaterThan(next);
    expect(verdict.indexOf("{data.notice ?")).toBeGreaterThan(next);
  });
});

describe("the gauge lozenge is never squeezed", () => {
  // Found by hand on MOC-14 in the narrow context panel: the title and the lozenge shared a
  // space-between row, and "WITHIN · ESTIMATE" was cut to "WITHIN · ESTIM...".
  it("draws the lozenge before the title in a row that wraps", () => {
    const g = src.slice(src.indexOf("const LimitGauge"), src.indexOf("const SOURCE_LOOK"));
    const row = g.slice(g.indexOf("<Inline"), g.indexOf("</Inline>"));
    expect(row).toMatch(/shouldWrap/);
    expect(row).not.toMatch(/spread="space-between"/);
    expect(row.indexOf("<Lozenge")).toBeGreaterThan(-1);
    expect(row.indexOf("<Lozenge")).toBeLessThan(row.indexOf("{g.title}"));
  });
});

describe("the panel buttons keep their size", () => {
  // Found by hand on MOC-13 in the wide panel: "Edit change" stretched to half the width,
  // and the subtle Re-check and Show the maths read as plain text.
  it("puts the verdict buttons in an Inline, with no subtle Re-check or Show the maths", () => {
    const row = verdict.slice(verdict.indexOf("<Inline>\n        <ButtonGroup>"), verdict.indexOf("</ButtonGroup>"));
    expect(row).toMatch(/Re-check/);
    expect(row).toMatch(/Show the maths/);
    expect(row).not.toMatch(/appearance="subtle"/);
  });

  it("puts the form's Save and check in an Inline", () => {
    const form = src.slice(src.indexOf("const ChangeForm"), src.indexOf("const SURFACES"));
    expect(form).toMatch(/<Inline>\s*<ButtonGroup>\s*<LoadingButton appearance="primary"/);
  });
});

describe("the gauge bar is drawn from design tokens", () => {
  // Found by hand on MOC-13: UI Kit's ProgressBar has no red, so an exceeded limit drew a black bar.
  it("uses the danger and success tokens and a limit tick, not ProgressBar", () => {
    expect(src).not.toMatch(/<ProgressBar/);
    const bar = src.slice(src.indexOf("const BAR_COLOR"), src.indexOf("const LimitGauge"));
    expect(bar).toContain('"color.background.danger.bold"');
    expect(bar).toContain('"color.background.success.bold"');
    expect(bar).toMatch(/limitAt/);
  });
});

describe("the verdict history groups runs but hides no record", () => {
  // Found by hand on MOC-13: 16 identical BLOCK rows. The approver gets one line; the auditor
  // still reaches each record, with its hashes and Replay, under Details.
  it("lists every row of a group as a full history entry under Details", () => {
    const run = src.slice(src.indexOf("const HistoryRun"), src.indexOf("const History = ("));
    expect(run).toMatch(/g\.rows\.map\(\(r\) => \(\s*<HistoryEntry key=\{r\.id\} h=\{r\} inRun \/>/);
    expect(run).toContain("Details");
  });
});

describe("times and check names read the same everywhere in the panel", () => {
  // Found by hand on MOC-13 and MOC-18 (dev 8.15.0): the arithmetic ended "computed
  // 2026-12-09T10:18:12.872Z", and its headings led with the code ("C1 · Replacement in kind")
  // where the gauge above says "Pump shutoff pressure vs E-101 design pressure (C2)".
  it("prints the engine's time as UTC to the minute", () => {
    expect(src).toContain("computed ${utc(a.computedAt)}");
    expect(src).not.toContain("computed ${a.computedAt}");
  });

  it("puts the check's name first and its code in brackets", () => {
    expect(src).not.toContain("`${c.checkId} · ${CHECK_NAMES[c.checkId] ?? c.checkId}`");
    expect(src).toMatch(/const checkTitle = /);
    expect(src.match(/checkTitle\(c\.checkId\)/g)?.length).toBe(2);
  });
});

describe("a single history entry reads like the grouped ones", () => {
  // Found by hand on MOC-16 and MOC-18 (dev 8.15.0): a lone entry was titled "New version seen",
  // which an approver cannot read, and printed "Input #… · plant data #… · engine … · formulas …"
  // in the open, while a grouped entry keeps those behind Details.
  const entry = src.slice(src.indexOf("const HistoryEntry"), src.indexOf("const HistoryRun"));

  it("names a run the panel recorded on opening in plain words", () => {
    expect(src).not.toContain('"New version seen"');
    expect(src).toContain('"panel-view": "Checked when the panel first saw this change"');
  });

  it("keeps the hashes behind the entry's own toggle, open only inside a group's Details", () => {
    const hashes = entry.indexOf("`Input #${h.changeHash}");
    expect(hashes).toBeGreaterThan(-1);
    expect(entry.slice(hashes - 40, hashes)).toMatch(/\{inRun \|\| maths \? /);
    expect(entry).toContain('"Arithmetic and record"');
    expect(src).toMatch(/<HistoryEntry key=\{r\.id\} h=\{r\} inRun \/>/);
  });
});
