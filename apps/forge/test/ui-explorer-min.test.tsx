// @vitest-environment jsdom
/**
 * The minimal plant explorer that moves the explorer module onto Custom UI (the full
 * screen is T-a2ca). Replaces explorer-layout.test.ts, which read the UI Kit source.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@forge/bridge", () => ({ invoke: bridge.invoke, router: { open: bridge.open } }));

import { ExplorerMinimal } from "../ui/src/screens/ExplorerMinimal";

const row = (key: string, status: "BLOCK" | "PASS" | null, tag: string | null) => ({
  key,
  summary: `Change on ${tag}`,
  url: `/browse/${key}`,
  status: "Draft",
  open: true,
  tag,
  changeType: status ? "permanent" : null,
  expiry: null,
  verdict: status ? { status, allowed: status === "PASS", headline: "h" } : null,
  approval: "not-approved",
  refused: status === "BLOCK",
  overdue: false,
});

const PAGE = {
  project: "MOC",
  rows: [row("MOC-23", "BLOCK", "P-101"), row("MOC-24", "PASS", "E-101"), row("MOC-30", null, null)],
  counts: { all: 3, open: 3, refused: 1, overdue: 0 },
  warnings: [],
  computedAt: "2026-12-12T10:00:00Z",
  clock: null,
};

beforeEach(() => {
  bridge.invoke.mockReset();
  bridge.open.mockReset();
});
afterEach(cleanup);

describe("ExplorerMinimal", () => {
  it("draws one row per work item: the key as a link, the tag and the status mark", async () => {
    bridge.invoke.mockResolvedValue(PAGE);
    const { container } = render(<ExplorerMinimal />);
    const link = await screen.findByRole("link", { name: "MOC-23" });
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(screen.getByText("P-101")).toBeTruthy();
    expect(container.querySelector('tbody tr [data-status="BLOCK"]')).not.toBeNull();
    fireEvent.click(link);
    expect(bridge.open).toHaveBeenCalledWith("/browse/MOC-23");
  });

  it("shows the backend's error text and a Retry button", async () => {
    bridge.invoke.mockResolvedValue({ error: "x" });
    render(<ExplorerMinimal />);
    expect(await screen.findByText("x")).toBeTruthy();
    bridge.invoke.mockResolvedValue(PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "MOC-23" })).toBeTruthy();
  });
});
