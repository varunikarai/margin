// @vitest-environment jsdom
/** The register admin page on Custom UI: the in-use strip, check and import, the diff, the banners, history and sample. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitValueHint } from "../ui/src/screens/registerHints";
import type { RegisterCheck, RegisterStatus, SampleStatus } from "../ui/src/types";

const bridge = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@forge/bridge", () => ({ invoke: bridge.invoke }));

import { Register } from "../ui/src/screens/Register";

const BUNDLED: RegisterStatus = {
  source: "bundled",
  count: 50,
  counts: { items: 50, values: 159, byKind: { psv: 14, pump: 10, exchanger: 8, line: 8, transmitter: 5, vessel: 5 } },
};
const SAMPLE: SampleStatus = { projectKey: "PLANT", ours: true, items: [{ slot: "change-1", key: "MOC-23", summary: "P-101: replace impeller" }] };
const CLEAN: RegisterCheck = { errors: [], count: 50, diff: { added: [], removed: [], changed: ["E-101"], unchanged: 49 }, canImport: false };

function page(status: RegisterStatus, answers: Record<string, (p: unknown) => unknown> = {}) {
  bridge.invoke.mockImplementation((key: string, payload: unknown) => {
    if (answers[key]) return Promise.resolve(answers[key]!(payload));
    if (key === "registerStatus") return Promise.resolve(status);
    if (key === "sampleStatus") return Promise.resolve(SAMPLE);
    return Promise.resolve({});
  });
  return render(<Register />);
}
const paste = (text: string) => fireEvent.change(screen.getByLabelText(/Register as CSV/), { target: { value: text } });
const click = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

beforeEach(() => bridge.invoke.mockReset());
afterEach(cleanup);

describe("the register page", () => {
  it("shows the register in use with its counts, and says plainly why Import is off", async () => {
    const { container } = page(BUNDLED);
    expect(await screen.findByText("This install reads the bundled demo plant, so Import is off; Check shows what an import would change.")).toBeTruthy();
    const strip = container.querySelector(".inuse")!;
    expect(strip.textContent).toContain("50 items");
    expect(strip.textContent).toContain("159 values");
    expect(strip.textContent).toContain("psv 14");
    expect(container.textContent).not.toMatch(/MARGIN_PLANT_SOURCE|redeploy/);
    // Jira prints the page title; the page does not print it again.
    expect(container.querySelector("h1")).toBeNull();
  });

  it("labels every text area", async () => {
    const { container } = page(BUNDLED);
    await screen.findByText("Demo plant in use");
    for (const t of container.querySelectorAll("textarea")) expect(screen.getByLabelText(/./, { selector: `#${t.id}` })).toBe(t);
  });

  it("keeps Check enabled on an empty box and says to paste a register first", async () => {
    page(BUNDLED);
    await screen.findByText("Demo plant in use");
    expect((screen.getByRole("button", { name: "Check" }) as HTMLButtonElement).disabled).toBe(false);
    await click("Check");
    expect(screen.getByText(/^Paste a register first: CSV with the columns tag, kind, name, field, value, unit, source, ref/)).toBeTruthy();
    expect(bridge.invoke).not.toHaveBeenCalledWith("registerCheck", expect.anything());
  });

  it("keeps Import off when the install cannot import", async () => {
    page(BUNDLED, { registerCheck: () => CLEAN });
    await screen.findByText("Demo plant in use");
    paste("tag,kind\n");
    await click("Check");
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows each value moved, with was, now and how far, and warns on a tenfold move", async () => {
    const moved = "E-101.designPressure: 10 barg → 145 barg, about 14.5 times larger";
    const { container } = page(BUNDLED, {
      registerCheck: () => ({ ...CLEAN, suspect: [moved], valueDiff: [{ tag: "E-101", field: "designPressure", was: 10, now: 145, unit: "barg" }] }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    const row = container.querySelector(".valuediff tbody tr")!;
    expect([...row.querySelectorAll("td,th")].map((c) => c.textContent)).toEqual(["E-101", "designPressure", "10", "145", "barg", "×14.5"]);
    expect(screen.getByText(/^1 value moved ten times or more: check the unit before importing/)).toBeTruthy();
    expect(screen.getByText(moved)).toBeTruthy();
  });

  it("shows no ratio for an added value or a text value", async () => {
    const { container } = page(BUNDLED, {
      registerCheck: () => ({
        ...CLEAN,
        valueDiff: [
          { tag: "L-101", field: "maxTemperature", was: null, now: 60, unit: "degC" },
          { tag: "P-101", field: "service", was: "water", now: "glycol", unit: "-" },
        ],
      }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    for (const r of container.querySelectorAll(".valuediff tbody tr")) expect(r.lastElementChild!.textContent).toBe("");
    expect(container.querySelector(".valuediff tbody tr td:nth-child(3)")!.textContent).toBe("none");
  });

  it("names out-of-range and dropped values in today's words, and the split-value hint under the problems", async () => {
    page(BUNDLED, { registerCheck: () => ({ ...CLEAN, outOfRange: ["L-101.compressibility …"], dropped: ["E-101.alarmHigh …"] }) });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    expect(screen.getByText(/^1 value outside the usual range for a liquid: check the unit before importing/)).toBeTruthy();
    expect(screen.getByText(/^1 value on record not in this import: check nothing was left out/)).toBeTruthy();
    cleanup();
    const errors = [{ line: 3, message: "expected 8 columns, found 9" }];
    page(BUNDLED, { registerCheck: () => ({ errors, canImport: false }) });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    expect(screen.getByText("1 problem: nothing will be imported")).toBeTruthy();
    expect(screen.getByText(splitValueHint(errors)!)).toBeTruthy();
  });

  it("lists the imports as a revision table, newest first", async () => {
    const { container } = page({
      source: "sql",
      count: 51,
      state: { status: "ready", count: 51, at: "2026-12-12T10:00:00Z", how: "import", by: "u1" },
      imports: [
        { id: "2", at: "2026-12-12T10:00:00Z", outcome: "imported", newHash: "bbbbbbbbbbbbbbbb", oldHash: "aaaaaaaaaaaaaaaa", count: 51, diff: { added: ["V-200"], removed: [], changed: ["E-101"], unchanged: 49 } },
        { id: "1", at: "2026-12-11T10:00:00Z", outcome: "failed", error: "the register refused it", newHash: "cccc", count: 0, diff: { added: [], removed: [], changed: [], unchanged: 0 } },
      ],
    });
    await screen.findByText(/Equipment register in use/);
    const rows = container.querySelectorAll(".imports tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Imported");
    expect(rows[0]!.textContent).toContain("#aaaaaaaaaaaa → #bbbbbbbbbbbb");
    expect(rows[1]!.textContent).toContain("Failed");
  });
});

describe("the sample controls", () => {
  it("asks before deleting, then removes with the confirmation the resolver needs", async () => {
    page(BUNDLED, { removeSample: () => ({ projectKey: "PLANT", deleted: SAMPLE.items, gone: [], kept: [] }) });
    await screen.findByText(/MOC-23: P-101: replace impeller/);
    await click("Remove sample data");
    const ask = screen.getByText("Delete 1 sample work items from PLANT?").closest(".banner") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(ask).getByRole("button", { name: "Delete sample items" }));
    });
    expect(bridge.invoke).toHaveBeenCalledWith("removeSample", { confirm: "remove" });
    expect(screen.getByText(/^Removed 1 sample item from PLANT/)).toBeTruthy();
  });
});
