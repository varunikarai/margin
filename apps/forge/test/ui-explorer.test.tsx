// @vitest-environment jsdom
/**
 * The plant explorer screen, drawn from rows the real backend functions build on the demo plant:
 * first each state of the page as a static render, then the screen itself with the resolver mocked.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@forge/bridge", () => ({
  invoke: bridge.invoke,
  router: { open: bridge.open },
  view: { getContext: async () => ({ siteUrl: "https://x.atlassian.net" }) },
}));

import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { type ExplorerRow, countRows, explorerRow, sortRows } from "../backend/core/explorer.ts";
import { approvalState, buildRecord, changeHash, hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMapOrNull } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import { Explorer, ExplorerView, type ExplorerViewProps } from "../ui/src/screens/Explorer";
import { approvalView, headline, pathCallout, typeText } from "../ui/src/screens/explorerView";

const NOW = new Date("2026-12-05T06:00:00Z");
const plant = loadPlant();
// The same plant before a register import lowered E-102's design pressure.
const older = plant.map((e) => (e.tag === "E-102" ? { ...e, design: { ...e.design, designPressure: { value: 18, unit: "barg", source: "DATASHEET" as const } } } : e));

interface Options {
  status?: string;
  category?: string;
  /** Approved on this plant data. */
  approvedOn?: typeof plant;
  /** Edited to this since the approval. */
  editedTo?: Record<string, unknown>;
  flagged?: boolean;
}

/** One row as getExplorer builds it for a seeded change; slot 0 is a work item with no change. */
function row(key: string, slot: number, o: Options = {}): ExplorerRow {
  const issue = { key, summary: `summary of ${key}`, statusName: o.status ?? "Technical review", statusCategory: o.category ?? "indeterminate" };
  const seeded = DEMO_CHANGES.find((d) => d.slot === `change-${slot}`)?.change;
  if (!seeded) return explorerRow(issue, undefined, null, undefined);
  const raw = o.editedTo ?? seeded;
  const assessment = checkRaw(key, raw, plant, NOW);
  const records = o.approvedOn
    ? [buildRecord({ issueKey: key, raw: seeded, plant: o.approvedOn, assessment: checkRaw(key, seeded, o.approvedOn, new Date("2026-11-20T08:00:00Z")), surface: "validator", actor: { accountId: "acc" } })]
    : [];
  return explorerRow(
    issue,
    raw,
    assessment,
    approvalState(records, changeHash(raw), hashOf(plant)),
    o.flagged ? { at: "2026-12-05T04:00:00Z", line: "overdue" } : undefined,
    plantMapOrNull(assessment, plant),
  );
}

const pageOf = (rows: ExplorerRow[], extra: Partial<NonNullable<ExplorerViewProps["page"]>> = {}) => ({
  project: "MOC",
  rows: sortRows(rows),
  counts: countRows(rows),
  warnings: [],
  computedAt: NOW.toISOString(),
  clock: { at: "2026-12-05T04:00:00Z", checked: 1, overdue: 1 },
  ...extra,
});

const draw = (props: Partial<ExplorerViewProps>) =>
  renderToStaticMarkup(
    <ExplorerView page={null} error={null} loading={false} filter="all" onFilter={() => {}} onLoad={() => {}} site="https://x.atlassian.net" chosen={null} onChoose={() => {}} wide {...props} />,
  );

/** The markup as a reader meets it: tags out, entities back. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
/** One change's row, without the detail sheet. */
const rowOf = (html: string, key: string) => words(html.slice(html.indexOf(`data-row="${key}"`)).split("</tr>")[0]!);

const ROWS = [
  row("MOC-1", 1),
  row("MOC-2", 2, { status: "Approved", approvedOn: plant }),
  row("MOC-3", 3),
  row("MOC-5", 5, { status: "Implemented", approvedOn: plant, flagged: true }),
  row("MOC-6", 6),
  row("MOC-12", 1, { status: "Closed", category: "done" }),
  row("MOC-20", 0),
];

describe("the headline", () => {
  it("counts the open changes whose approval is refused, and says when closed ones are left out", () => {
    expect(headline(ROWS)).toEqual({ text: "3 changes cannot be approved today", note: "1 closed change would be refused too, and is not in this count." });
  });

  it("reads right for one, none, and no open change", () => {
    expect(headline([row("MOC-1", 1), row("MOC-2", 2)])).toEqual({ text: "1 change cannot be approved today" });
    expect(headline([row("MOC-2", 2)])).toEqual({ text: "No open change is refused approval today" });
    expect(headline([row("MOC-20", 0)])).toEqual({ text: "No open change to check" });
  });

  it("is the page's only title: Jira prints the page name above it", () => {
    const html = draw({ page: pageOf(ROWS) });
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(words(html)).not.toMatch(/plant explorer/i);
  });
});

describe("what the page says about itself", () => {
  const text = words(draw({ page: pageOf(ROWS) }));

  it("names the project, the check time and that opening it records nothing", () => {
    expect(text).toContain("Every work item in MOC. Verdicts are computed now against the plant data on record, 2026-12-05 06:00 UTC; opening this page records nothing.");
  });

  it("gives the daily clock's last run, or that it has not run", () => {
    expect(text).toContain("Daily C4 clock: last run 2026-12-05 04:00 UTC, 1 open temporary change checked, 1 overdue.");
    expect(words(draw({ page: pageOf(ROWS, { clock: null }) }))).toContain("Daily C4 clock: no run yet.");
  });

  it("tallies the four statuses, and says NEEDS_DATA is refused", () => {
    expect(text).toContain("Verdicts now: 6 of 7 work items carry a change");
    expect(text).toMatch(/Blocked 3 breaks a design limit or rule: approval refused/);
    expect(text).toMatch(/Data needed 1 cannot be confirmed with the data on record: approval refused/);
    expect(text).toMatch(/MOC review 1 .*?: may be approved/);
    expect(text).toMatch(/Within limits 1 within the limits checked: may be approved/);
  });

  it("shows the four filters with the backend's counts", () => {
    for (const label of ["All (7)", "Open (6)", "Approval refused (4)", "Overdue temporary (1)"]) expect(text).toContain(label);
  });
});

describe("the change table", () => {
  const html = draw({ page: pageOf(ROWS) });

  it("puts open changes above closed ones, worst verdict first inside each group", () => {
    const keys = (h: string) => [...h.matchAll(/data-row="([^"]+)"/g)].map((m) => m[1]);
    expect(keys(html)).toEqual(["MOC-1", "MOC-5", "MOC-6", "MOC-2", "MOC-3", "MOC-12"]);
    const closed = { status: "Closed", category: "done" };
    const rows = [row("MOC-30", 3, closed), row("MOC-31", 1, closed), row("MOC-32", 3), row("MOC-33", 1)];
    expect(keys(draw({ page: pageOf(rows) }))).toEqual(["MOC-33", "MOC-32", "MOC-31", "MOC-30"]);
  });

  it("puts the items with no change after the changes, under their own heading", () => {
    expect(html.indexOf("No change recorded (1)")).toBeGreaterThan(html.lastIndexOf("data-row="));
    expect(html.indexOf("summary of MOC-20")).toBeGreaterThan(html.indexOf("No change recorded (1)"));
  });

  it("links each work item to Jira", () => {
    expect(html).toContain('href="https://x.atlassian.net/browse/MOC-1"');
  });

  it("shows the value against the limit the verdict is read by", () => {
    expect(rowOf(html, "MOC-1")).toContain("over by 0.80 barg");
    expect(rowOf(html, "MOC-1")).toContain("approval refused");
  });

  it("never shows an unconfirmed estimate as within", () => {
    expect(rowOf(html, "MOC-6")).toContain("NOT CONFIRMED");
    expect(rowOf(html, "MOC-6")).not.toMatch(/within/i);
  });

  it("says plainly when there is no number", () => {
    expect(rowOf(html, "MOC-5")).toContain("No number: this verdict compared no value with a limit.");
  });

  it("marks an overdue temporary change, with the clock's flag in the panel's words", () => {
    expect(rowOf(html, "MOC-5")).toMatch(/Temporary, until 2026-12-01 Overdue The daily check flagged it on 2026-12-05 04:00 UTC\./);
  });

  it("says a temporary change has no end date, whether it was left out or saved blank", () => {
    for (const expiry of [null, "", " "]) expect(typeText({ ...row("MOC-5", 5), expiry })).toBe("Temporary, no end date");
    expect(typeText({ ...row("MOC-5", 5), expiry: "2026-12-01" })).toBe("Temporary, until 2026-12-01");
  });

  it("counts one change in the singular", () => {
    expect(words(draw({ page: pageOf([row("MOC-1", 1)]) }))).toContain("Verdicts now: 1 of 1 work item carries a change");
  });

  it("draws 25 rows, then offers the rest", () => {
    const many = draw({ page: pageOf(Array.from({ length: 30 }, (_, i) => row(`MOC-${i + 1}`, 1))) });
    expect(many.match(/data-row=/g)).toHaveLength(25);
    expect(words(many)).toContain("25 of 30 shown. Show 5 more");
  });
});

describe("the approval column", () => {
  it("reads a plain Approved only while the approval covers the change", () => {
    expect(approvalView(row("MOC-2", 2, { status: "Approved", approvedOn: plant }))).toEqual({ text: "Approved", tone: "holds", detail: "2026-11-20 08:00 UTC" });
    expect(approvalView(row("MOC-2", 2))).toEqual({ text: "Not approved", tone: "none" });
  });

  it("sets every other approval apart in words and tone", () => {
    const edited = { ...DEMO_CHANGES[1]!.change, newSpec: { impellerDiameter: { value: 262, unit: "mm" } } };
    expect(approvalView(row("MOC-2", 2, { status: "Approved", approvedOn: older }))).toMatchObject({ text: "Approved on older plant data", tone: "stale" });
    expect(approvalView(row("MOC-2", 2, { status: "Approved", approvedOn: plant, editedTo: edited }))).toMatchObject({ text: "Edited after approval", tone: "stale" });
    expect(approvalView(row("MOC-5", 5, { status: "Implemented", approvedOn: plant }))).toMatchObject({ text: "Approved, now expired", tone: "stale" });
    expect(approvalView({ ...row("MOC-2", 2), approval: "unknown" })).toMatchObject({ text: "History unreadable", tone: "stale" });
  });

  it("says where an approved item went when it was moved back", () => {
    const back = row("MOC-14", 2, { status: "Draft", category: "new", approvedOn: plant });
    expect(approvalView(back)).toEqual({ text: "Was approved", tone: "stale", detail: "2026-11-20 08:00 UTC, since moved back to Draft" });
  });
});

describe("the path sheet", () => {
  it("hints until a row is chosen, then shows that change's path", () => {
    expect(words(draw({ page: pageOf(ROWS) }))).toContain("Point at a change");
    const chosen = words(draw({ page: pageOf(ROWS), chosen: "MOC-1" }));
    expect(chosen).not.toContain("Point at a change");
    expect(chosen).toContain("P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg.");
  });

  it("draws the path, with the value on the item whose limit it passes", () => {
    const html = draw({ page: pageOf(ROWS), chosen: "MOC-1" });
    expect([...html.matchAll(/data-tag="([^"]+)"/g)].map((m) => m[1])).toEqual(["P-101", "E-101", "PSV-101"]);
    expect(html.match(/class="cloud/g)).toHaveLength(1);
    expect(pathCallout(row("MOC-1", 1))).toEqual({ governingTag: "E-101", value: "10.80 barg" });
    // Read out once: the drawing's own label is the sentence under it.
    expect(html).toMatch(/aria-hidden="true"><div class="path">/);
  });

  it("puts the joint value in the sentence, not on a drawing of this change alone", () => {
    const alone = row("MOC-8", 8);
    expect(pathCallout(alone)).toEqual({ governingTag: "E-101", value: "9.82 barg" });
    const joint = { ...alone, governing: { ...alone.governing!, checkId: "B7", value: 10.2385, exceeded: true } };
    expect(pathCallout(joint)).toEqual({});
  });

  it("says so when the change has no path", () => {
    const html = draw({ page: pageOf(ROWS), chosen: "MOC-5" });
    expect(words(html)).toContain("No pressure path to draw for this change.");
    expect(html).not.toContain("path-svg");
  });

  it("goes back to the hint when a filter hides the chosen row", () => {
    expect(words(draw({ page: pageOf(ROWS), chosen: "MOC-3", filter: "refused" }))).toContain("Point at a change");
  });

  it("opens under its row on a narrow page, from a button", () => {
    const html = draw({ page: pageOf(ROWS), chosen: "MOC-1", wide: false });
    expect(html).toMatch(/aria-expanded="true"[^>]*aria-label="Hide details of MOC-1"|aria-label="Hide details of MOC-1"[^>]*aria-expanded="true"/);
    expect(html.indexOf("P-101 at shutoff")).toBeLessThan(html.indexOf('data-row="MOC-5"'));
    expect(words(html)).not.toContain("Point at a change");
  });
});

describe("the other states", () => {
  it("says what it is waiting for", () => {
    expect(words(draw({ loading: true }))).toContain("Checking every change in the MOC project...");
  });

  it("gives the reason it could not load, and a retry", () => {
    const text = words(draw({ error: "The project could not be read" }));
    expect(text).toContain("The plant explorer could not load The project could not be read This page only reads, so nothing was changed.");
    expect(text).toContain("Try again");
  });

  it("keeps the last rows when a refresh fails", () => {
    const html = draw({ page: pageOf(ROWS), error: "Network connection lost" });
    expect(words(html)).toContain("Refresh failed Network connection lost The table below is from the last successful load. Try again");
    expect(html).toContain('data-row="MOC-1"');
  });

  it("shows the backend's warnings", () => {
    expect(words(draw({ page: pageOf(ROWS, { warnings: ["Only the newest 200 work items in MOC are listed."] }) }))).toContain("Warning Only the newest 200 work items in MOC are listed.");
  });

  it("explains an empty project and an empty filter", () => {
    expect(words(draw({ page: pageOf([]) }))).toContain("No work items in MOC Changes filed in MOC appear here with their verdict.");
    const calm = pageOf([row("MOC-2", 2)]);
    expect(words(draw({ page: calm, filter: "refused" }))).toContain("No change is refused approval Every recorded change checks as \"Within limits\" or \"MOC review\"");
    expect(words(draw({ page: calm, filter: "overdue" }))).toContain("Nothing overdue");
  });
});

describe("the screen at work", () => {
  let wide = true;
  beforeEach(() => {
    wide = true;
    bridge.invoke.mockReset().mockResolvedValue(pageOf(ROWS));
    bridge.open.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  const link = (key: string) => screen.findByRole("link", { name: key });
  const PATH = /P-101 at shutoff can reach 10\.80 barg/;

  it("opens a work item through Jira's router", async () => {
    render(<Explorer />);
    fireEvent.click(await link("MOC-1"));
    expect(bridge.open).toHaveBeenCalledWith("/browse/MOC-1");
  });

  it("shows a change's path when the pointer or the focus reaches its row", async () => {
    render(<Explorer />);
    const row1 = (await link("MOC-1")).closest("tr")!;
    expect(screen.queryByText(PATH)).toBeNull();
    fireEvent.mouseEnter(row1);
    expect(screen.getByText(PATH)).toBeTruthy();
    fireEvent.focus(await link("MOC-5"));
    expect(screen.queryByText(PATH)).toBeNull();
    expect(screen.getByText("No pressure path to draw for this change.")).toBeTruthy();
  });

  it("on a narrow page opens and closes a row with its button, and not by pointing at it", async () => {
    wide = false;
    render(<Explorer />);
    fireEvent.mouseEnter((await link("MOC-1")).closest("tr")!);
    expect(screen.queryByText(PATH)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details of MOC-1" }));
    expect(screen.getByText(PATH)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide details of MOC-1" }));
    expect(screen.queryByText(PATH)).toBeNull();
  });

  it("filters the table", async () => {
    render(<Explorer />);
    await link("MOC-3");
    fireEvent.click(screen.getByRole("button", { name: "Overdue temporary (1)" }));
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["MOC-5"]);
  });

  it("says why it could not load, and loads on Try again", async () => {
    bridge.invoke.mockResolvedValue({ error: "The project could not be read" });
    render(<Explorer />);
    expect(await screen.findByText("The project could not be read")).toBeTruthy();
    bridge.invoke.mockResolvedValue(pageOf(ROWS));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await link("MOC-1")).toBeTruthy();
  });

  it("keeps the table when a refresh fails, with the reason in plain words", async () => {
    render(<Explorer />);
    await link("MOC-1");
    bridge.invoke.mockRejectedValue(new Error("Error: Network connection lost\n  at fetch"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Network connection lost")).toBeTruthy());
    expect(await link("MOC-1")).toBeTruthy();
  });

  it("says so, and can try again, when a row cannot be drawn", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = pageOf([row("MOC-1", 1)]);
    (broken.rows[0]!.governing as { value: unknown }).value = null;
    bridge.invoke.mockResolvedValue(broken);
    render(<Explorer />);
    expect((await screen.findByRole("alert")).textContent).toContain("The plant explorer could not be drawn");
    bridge.invoke.mockResolvedValue(pageOf(ROWS));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("3 changes cannot be approved today")).toBeTruthy();
    log.mockRestore();
  });
});
