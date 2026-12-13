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

  it("shows each value moved, with the engine's own words on a tenfold move", async () => {
    // Found on dev: the engine compares absolute pressure ("about 13 times larger") while 145 / 10 on the
    // gauge numbers reads 14.5. The flagged row says what the engine says.
    const moved = "E-101.designPressure: 10 barg → 145 barg, about 13 times larger";
    const { container } = page(BUNDLED, {
      registerCheck: () => ({ ...CLEAN, suspect: [moved], valueDiff: [{ tag: "E-101", field: "designPressure", was: 10, now: 145, unit: "barg" }] }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    const row = container.querySelector(".valuediff tbody tr")!;
    expect([...row.querySelectorAll("td,th")].map((c) => c.textContent)).toEqual(["E-101", "designPressure", "10", "145", "barg", "about 13 times larger"]);
    expect(row.classList.contains("moved-flag")).toBe(true);
    expect(container.textContent).not.toContain("×14.5");
    expect(screen.getByText(/^1 value moved ten times or more: check the unit before importing/)).toBeTruthy();
    expect(screen.getByText(moved)).toBeTruthy();
  });

  it("shows a ratio only on a scale that starts at zero, in one unit", async () => {
    const { container } = page(BUNDLED, {
      registerCheck: () => ({
        ...CLEAN,
        diff: { added: [], removed: [], changed: ["P-101", "L-101", "E-101"], unchanged: 47 },
        valueDiff: [
          { tag: "P-101", field: "impellerDiameter", was: 240, now: 260, unit: "mm" },
          { tag: "L-101", field: "maxTemperature", was: 40, now: 60, unit: "degC" },
          { tag: "E-101", field: "designPressure", was: 10, now: 12, unit: "barg" },
        ],
      }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    expect([...container.querySelectorAll(".valuediff tbody tr")].map((r) => r.lastElementChild!.textContent)).toEqual(["×1.08", "", ""]);
  });

  it("shows no ratio for an added value or a text value", async () => {
    const { container } = page(BUNDLED, {
      registerCheck: () => ({
        ...CLEAN,
        diff: { added: [], removed: [], changed: ["L-101", "P-101"], unchanged: 48 },
        valueDiff: [
          { tag: "L-101", field: "compressibility", was: null, now: 4.6e-10, unit: "1/Pa" },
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

  it("shows the unit a value was in when it changed unit, and no ratio", async () => {
    const { container } = page(BUNDLED, {
      registerCheck: () => ({
        ...CLEAN,
        diff: { added: [], removed: [], changed: ["L-101"], unchanged: 49 },
        valueDiff: [{ tag: "L-101", field: "bulkModulus", was: 2200, now: 2.2, unit: "GPa", wasUnit: "MPa" }],
      }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    const cells = [...container.querySelectorAll(".valuediff tbody tr td, .valuediff tbody tr th")].map((c) => c.textContent);
    expect(cells).toEqual(["L-101", "bulkModulus", "2200 MPa", "2.2", "GPa", ""]);
  });

  it("leaves out the values of items wholly added or removed: the tag lists already name them", async () => {
    // Found on dev: a one-item CSV listed 159 rows, 158 of them the values of the 49 removed items.
    const { container } = page(BUNDLED, {
      registerCheck: () => ({
        ...CLEAN,
        diff: { added: ["V-200"], removed: ["P-101"], changed: ["E-101"], unchanged: 48 },
        valueDiff: [
          { tag: "E-101", field: "alarmHigh", was: 9, now: null, unit: "barg" },
          { tag: "P-101", field: "impellerDiameter", was: 240, now: null, unit: "mm" },
          { tag: "V-200", field: "designPressure", was: null, now: 8, unit: "barg" },
        ],
      }),
    });
    await screen.findByText("Demo plant in use");
    paste("csv");
    await click("Check");
    const rows = [...container.querySelectorAll(".valuediff tbody tr")];
    expect(rows.map((r) => r.firstElementChild!.textContent)).toEqual(["E-101"]);
    expect(container.querySelector(".valuediff caption")!.textContent).toBe("Values that change on changed items (1)");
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
    // Only the newest imports are listed, so a count from the bottom of the list would not be the import's number.
    expect([...container.querySelectorAll(".imports thead th")].map((h) => h.textContent)).not.toContain("Rev");
  });
});

describe("import on an install that keeps its own register", () => {
  const SQL: RegisterStatus = { source: "sql", count: 50, state: { status: "ready", count: 50, at: "2026-12-12T10:00:00Z", how: "seed" }, imports: [] };
  const OK: RegisterCheck = { ...CLEAN, canImport: true };

  it("imports only the text that was checked", async () => {
    page(SQL, { registerCheck: () => OK, registerImport: () => ({ errors: [], state: { ...SQL.state!, how: "import", count: 50 } }) });
    await screen.findByText("Equipment register in use");
    paste("checked text");
    await click("Check");
    const imp = () => screen.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(imp().disabled).toBe(false);
    paste("checked text, then edited");
    expect(imp().disabled).toBe(true);
    paste("checked text");
    await click("Import");
    expect(bridge.invoke).toHaveBeenCalledWith("registerImport", { csv: "checked text" });
    expect(screen.getByText(/^Imported 50 items\. Every check from now on runs against this register\./)).toBeTruthy();
  });

  // Review of PR 215: Check pressed during an import cleared the busy state and enabled Import again.
  it("keeps every button off while a call is running", async () => {
    let finish!: (v: unknown) => void;
    page(SQL, { registerCheck: () => OK, registerImport: () => new Promise((r) => (finish = r)) });
    await screen.findByText("Equipment register in use");
    paste("csv");
    await click("Check");
    await click("Import");
    for (const b of screen.getAllByRole("button").filter((b) => b.closest(".reg-actions") && !b.closest(".sample"))) {
      if (b.closest("section")?.querySelector("#register-csv")) expect((b as HTMLButtonElement).disabled, b.textContent!).toBe(true);
    }
    await act(async () => finish({ errors: [] }));
  });

  it("names each problem and the history failure when an import is refused", async () => {
    page(SQL, {
      registerCheck: () => OK,
      registerImport: () => ({ errors: [{ line: 4, message: "unknown kind" }], historyError: "the import history could not be written" }),
    });
    await screen.findByText("Equipment register in use");
    paste("csv");
    await click("Check");
    await click("Import");
    const box = screen.getByText("Not imported").closest(".banner") as HTMLElement;
    expect(within(box).getByText("Line 4: unknown kind")).toBeTruthy();
    expect(within(box).getByText("the import history could not be written")).toBeTruthy();
  });

  it("says so when the register in use cannot be shown, and when the history cannot be read", async () => {
    bridge.invoke.mockImplementation((key: string) =>
      key === "registerStatus" ? Promise.reject(new Error("not an administrator")) : Promise.resolve(SAMPLE),
    );
    render(<Register />);
    expect(await screen.findByText("The register could not be shown")).toBeTruthy();
    cleanup();
    page({ ...SQL, imports: undefined, importsError: "storage refused" });
    expect(await screen.findByText("The import history could not be read")).toBeTruthy();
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
