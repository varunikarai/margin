// @vitest-environment jsdom
/**
 * Layout rules for the Margin panel that a reader feels in the first seconds, each found by
 * hand on dev and once checked on the UI Kit source; now checked on the rendered Custom UI panel.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitReason } from "../src/frontend/historyGroups";
import { utc } from "../src/frontend/look";
import type { HistoryRow, PanelData } from "../ui/src/types";
import { MOC23 } from "./ui-panel-fixtures";

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), requestJira: vi.fn() }));
vi.mock("@forge/bridge", () => ({
  invoke: bridge.invoke,
  requestJira: bridge.requestJira,
  router: { open: vi.fn() },
  events: { on: vi.fn(() => Promise.resolve({ unsubscribe: () => undefined })) },
  view: { getContext: vi.fn(() => Promise.resolve({ extension: { issue: { key: "MOC-23" } } })) },
}));

import { Panel } from "../ui/src/screens/Panel";

function show(d: PanelData) {
  bridge.invoke.mockImplementation((key: string) => (key === "getPanel" ? Promise.resolve(d) : Promise.resolve({ incidents: [], changes: [], pages: [] })));
  return render(<Panel mode="panel" />);
}
const precedes = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

beforeEach(() => {
  bridge.invoke.mockReset();
  bridge.requestJira.mockReset();
  sessionStorage.clear();
});
afterEach(cleanup);

describe("the verdict comes first", () => {
  // Found by hand on MOC-17: the C4 clock flag and the "edited after approval" notice sat
  // above the verdict, so the first thing an approver read was two red boxes of detail.
  it("draws the status and Next before the clock flag and the approval notice", async () => {
    const d = MOC23();
    d.clock = { at: "2026-12-12T02:00:00.000Z", line: "C4 overdue", stillOverdue: true };
    d.notice = { appearance: "warning", title: "Edited after approval", text: "The change was edited after it was approved." };
    const { container } = show(d);
    await screen.findByText(d.assessment!.headline);
    const lit = container.querySelector('[aria-current="true"]')!;
    const next = screen.getByText(d.next!);
    expect(precedes(lit, next)).toBe(true);
    expect(precedes(next, screen.getByText("Edited after approval"))).toBe(true);
    expect(precedes(next, screen.getByText(/Clock record: C4 overdue/))).toBe(true);
  });
});

describe("the gauge state is never squeezed", () => {
  // Found by hand on MOC-14 in the narrow context panel: "WITHIN · ESTIMATE" was cut off.
  it("puts each limit's state word before its title", async () => {
    const { container } = show(MOC23());
    await screen.findByText(MOC23().assessment!.headline);
    for (const bar of container.querySelectorAll(".limitbar")) {
      expect(precedes(bar.querySelector(".limitbar-state")!, bar.querySelector(".limitbar-title")!)).toBe(true);
    }
  });
});

describe("the panel buttons read as buttons", () => {
  // Found by hand on MOC-13: the subtle Re-check and Show the maths read as plain text.
  it("draws Re-check and Show the maths as real buttons, and Save and check as the primary one", async () => {
    show(MOC23());
    await screen.findByText(MOC23().assessment!.headline);
    for (const name of ["Re-check", "Show the maths"]) expect(screen.getByRole("button", { name }).className).toContain("btn-secondary");
    fireEvent.click(screen.getByRole("button", { name: "Edit change" }));
    expect(screen.getByRole("button", { name: "Save and check" }).className).toContain("btn-primary");
  });
});

describe("times and check names read the same everywhere in the panel", () => {
  // Found by hand on MOC-13 and MOC-18: the arithmetic ended "computed 2026-12-09T10:18:12.872Z",
  // and its headings led with the code where the bar above leads with the name.
  it("prints the engine's time as UTC to the minute, and the check's name before its code", async () => {
    const d = MOC23();
    show(d);
    await screen.findByText(d.assessment!.headline);
    fireEvent.click(screen.getByRole("button", { name: "Show the maths" }));
    expect(screen.getByText(new RegExp(`computed ${utc(d.assessment!.computedAt)}$`))).toBeTruthy();
    expect(screen.getByText("Pump shutoff pressure (C2)")).toBeTruthy();
    expect(screen.queryByText(d.assessment!.computedAt, { exact: false })).toBeNull();
  });
});

const run = (id: string, over: Partial<HistoryRow> = {}): HistoryRow => ({ ...MOC23().history![0]!, id, ...over });

describe("the verdict history groups runs but hides no record", () => {
  // Found by hand on MOC-13: 16 identical BLOCK rows. The approver gets one line; the auditor
  // still reaches each record, with its hashes and Replay, under Details.
  it("lists every row of a group as a full entry under Details", async () => {
    const d = MOC23();
    d.history = [run("a"), run("b", { surface: "validator" }), run("c")];
    const { container } = show(d);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelectorAll(".revs > li")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Details: each of the 3 runs/ }));
    const nested = container.querySelectorAll(".revs-nested > li");
    expect(nested).toHaveLength(3);
    for (const li of nested) {
      expect(within(li as HTMLElement).getByRole("button", { name: "Replay" })).toBeTruthy();
      expect(li.textContent).toContain("Input #");
    }
  });
});

describe("a single history entry reads like the grouped ones", () => {
  // Found by hand on MOC-16 and MOC-18: a lone entry was titled "New version seen", and printed
  // its hashes in the open while a grouped entry keeps them behind Details.
  it("names a run recorded on opening in plain words, and keeps its hashes behind its own toggle", async () => {
    const d = MOC23();
    d.history = [run("a", { surface: "panel-view" })];
    const { container } = show(d);
    await screen.findByText(d.assessment!.headline);
    expect(screen.getByText(/^Checked when the panel first saw this change/)).toBeTruthy();
    expect(container.querySelector(".rev-hash")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Arithmetic and record" }));
    expect(container.querySelector(".rev-hash")!.textContent).toContain(`Input #${d.history[0]!.changeHash}`);
  });

  // Found by hand on MOC-17: a lone BLOCK sat on a "BLOCK × 2" group with the same words; only the
  // hashes behind a toggle showed the formulas had moved.
  it("says why it is not grouped with the entry below", async () => {
    const d = MOC23();
    d.history = [run("a", { formulas: "C2-1.3.1" }), run("b", { formulas: "C2-1.3.0" })];
    show(d);
    await screen.findByText(d.assessment!.headline);
    expect(screen.getByText(splitReason(d.history[0]!, d.history[1]!)!)).toBeTruthy();
  });
});

describe("an incident's empty panel", () => {
  // Found by hand on MOC-19…21: an incident record showed a primary "Propose a change".
  it("does not lead with a primary Propose a change", async () => {
    bridge.requestJira.mockResolvedValue({ ok: true, json: () => Promise.resolve({ fields: { summary: "Incident 2025-08-14: P-101 tripped", issuetype: { name: "Bug" } } }) });
    const { container } = show({ equipment: [], history: [] });
    await act(async () => undefined);
    expect(await screen.findByText("An incident, not a change")).toBeTruthy();
    expect(container.querySelector(".btn-primary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Propose a change" })).toBeNull();
  });
});
