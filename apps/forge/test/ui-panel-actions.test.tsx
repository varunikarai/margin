// @vitest-environment jsdom
/** The panel's actions in Custom UI: the change form (as a datasheet) and the MOC package. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPlant } from "../backend/core/plant.ts";
import { PROPOSAL_FIELDS, equipmentOptions } from "../backend/core/proposal.ts";
import { magnitudeWarning } from "../src/frontend/magnitude";
import { savedNote } from "../src/frontend/next";
import { utc } from "../src/frontend/look";
import { MOC23 } from "./ui-panel-fixtures";

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@forge/bridge", () => ({
  invoke: bridge.invoke,
  requestJira: vi.fn(),
  router: { open: bridge.open },
  events: { on: vi.fn(() => Promise.resolve({ unsubscribe: () => undefined })) },
  view: { getContext: vi.fn(() => Promise.resolve({ extension: { issue: { key: "MOC-23" } } })) },
}));

import { ChangeForm } from "../ui/src/screens/ChangeForm";
import { MocPackage } from "../ui/src/screens/MocPackage";
import { FIELDS } from "../ui/src/screens/proposalFields";

const equipment = equipmentOptions(loadPlant()) as unknown as Parameters<typeof ChangeForm>[0]["equipment"];

beforeEach(() => bridge.invoke.mockReset());
afterEach(cleanup);

describe("ChangeForm", () => {
  it("offers every field the backend reads", () => {
    for (const f of PROPOSAL_FIELDS) expect(FIELDS.map((x) => x.key)).toContain(f.key);
  });

  it("sets its placeholders in the muted ink, not the browser's own grey", () => {
    // ui-tokens.test.ts holds --muted at 4.5:1 or better on the sheet, light and dark.
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../ui/src/screens/form.css"), "utf8");
    expect(css).toMatch(/\.change-form input::placeholder \{\s*color: var\(--muted\);\s*opacity: 1;/);
  });

  it("warns while typing, with the same words as before", () => {
    render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent" }} onSaved={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Impeller diameter"), { target: { value: "9,5" } });
    expect(screen.getByText(magnitudeWarning("impellerDiameterMm", "9,5", "240 mm")!)).toBeTruthy();
  });

  it("labels each register value and ties it to its input, for narrow panels and screen readers", () => {
    const { container } = render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent" }} onSaved={() => undefined} />);
    const cell = container.querySelector('[data-label="Register"]')!;
    expect(cell.textContent).toBe("240 mm");
    expect(screen.getByLabelText("Impeller diameter").getAttribute("aria-describedby")).toContain(cell.id);
  });

  it("strikes the register's value through when a new one is typed", () => {
    const { container } = render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent" }} onSaved={() => undefined} />);
    expect(container.querySelector("s")).toBeNull();
    fireEvent.change(screen.getByLabelText("Impeller diameter"), { target: { value: "260" } });
    expect(container.querySelector("s")!.textContent).toBe("240 mm");
  });

  it("drops the pump fields when the item becomes a line, and offers the closed-in question", () => {
    render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent", impellerDiameterMm: "260" }} onSaved={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "L-101" } });
    expect(screen.queryByLabelText("Impeller diameter")).toBeNull();
    expect(screen.getByLabelText("Can be closed in at both ends while full of liquid")).toBeTruthy();
  });

  it("saves only the fields of the chosen item and hands the new verdict back", async () => {
    const d = MOC23();
    bridge.invoke.mockResolvedValue(d);
    const onSaved = vi.fn();
    render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent", impellerDiameterMm: "260" }} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "E-101" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save and check" }));
    });
    expect(bridge.invoke).toHaveBeenCalledWith("saveChange", { proposal: { assetTag: "E-101", changeType: "permanent" } });
    expect(onSaved).toHaveBeenCalledWith(d);
  });

  it("keeps the entries and says why when the save is refused", async () => {
    bridge.invoke.mockResolvedValue({ error: "Impeller diameter (mm): not a field of L-101 (a line)" });
    render(<ChangeForm equipment={equipment} initial={{ assetTag: "P-101", changeType: "permanent" }} onSaved={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Impeller diameter"), { target: { value: "260" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save and check" }));
    });
    expect(screen.getByText(/not a field of L-101/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Not saved");
    expect((screen.getByLabelText("Impeller diameter") as HTMLInputElement).value).toBe("260");
  });
});

describe("ChangeForm end date", () => {
  const until = { assetTag: "P-101", changeType: "temporary", expiry: "2027-01-31" };
  const save = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save and check" })));

  it("leaves the hidden end date out when the change becomes permanent, and keeps it for a change of mind", async () => {
    bridge.invoke.mockResolvedValue({ error: "not saved, so the form stays" });
    render(<ChangeForm equipment={equipment} initial={until} onSaved={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Permanent"));
    await save();
    expect(bridge.invoke).toHaveBeenLastCalledWith("saveChange", { proposal: { assetTag: "P-101", changeType: "permanent" } });
    fireEvent.click(screen.getByLabelText("Temporary (needs an end date)"));
    expect((screen.getByLabelText("Approved until") as HTMLInputElement).value).toBe("2027-01-31");
    await save();
    expect(bridge.invoke).toHaveBeenLastCalledWith("saveChange", { proposal: until });
  });

  it("shows an end date recorded with a time, and saves it as recorded unless it is changed", async () => {
    const expiry = "2026-12-31T17:00:00+05:30";
    bridge.invoke.mockResolvedValue({ error: "not saved, so the form stays" });
    render(<ChangeForm equipment={equipment} initial={{ ...until, expiry }} onSaved={() => undefined} />);
    const field = screen.getByLabelText("Approved until") as HTMLInputElement;
    expect(field.value).toBe("2026-12-31");
    expect(screen.getByText(`Recorded now: ${expiry}`)).toBeTruthy();
    await save();
    expect(bridge.invoke).toHaveBeenLastCalledWith("saveChange", { proposal: { ...until, expiry } });
    fireEvent.change(field, { target: { value: "2027-01-15" } });
    expect(screen.queryByText(/^Recorded now: 2026/)).toBeNull();
    await save();
    expect(bridge.invoke).toHaveBeenLastCalledWith("saveChange", { proposal: { ...until, expiry: "2027-01-15" } });
  });
});

describe("Panel after a save", () => {
  it("shows savedNote's words", async () => {
    const before = MOC23();
    const after = MOC23();
    bridge.invoke.mockImplementation((key: string) => {
      if (key === "getPanel") return Promise.resolve(before);
      if (key === "saveChange") return Promise.resolve(after);
      return Promise.resolve({ incidents: [], changes: [], pages: [] });
    });
    const { Panel } = await import("../ui/src/screens/Panel");
    render(<Panel mode="panel" />);
    await screen.findByText(before.assessment!.headline);
    fireEvent.click(screen.getByRole("button", { name: /Change the proposal|Edit change|Correct the change/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save and check" }));
    });
    await waitFor(() => expect(screen.getByText(savedNote(before.assessment, after.assessment!))).toBeTruthy());
  });
});

describe("MocPackage", () => {
  const known = { url: "https://example.atlassian.net/wiki/x", title: "MOC-23 review record", verdict: "BLOCK", at: "2026-12-12T10:00:00.000Z", version: 2 };

  it("with a known page shows its link title and when it was last written", () => {
    render(<MocPackage known={known as never} onWritten={() => undefined} />);
    expect(screen.getByRole("link", { name: "MOC-23 review record" })).toBeTruthy();
    expect(screen.getByText(new RegExp(`written ${utc(known.at).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update MOC package" })).toBeTruthy();
  });

  it("with none offers to write one", () => {
    render(<MocPackage known={null} onWritten={() => undefined} />);
    expect(screen.getByRole("button", { name: "Write MOC package" })).toBeTruthy();
  });

  it("says what failed and offers a retry", async () => {
    bridge.invoke.mockResolvedValue({ error: "The plant space does not exist" });
    render(<MocPackage known={null} onWritten={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Write MOC package" }));
    });
    expect(screen.getByText("The MOC package was not written")).toBeTruthy();
    expect(screen.getByText("The plant space does not exist")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
