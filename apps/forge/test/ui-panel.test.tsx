// @vitest-environment jsdom
/** The Custom UI issue panel, read side: one render test per verdict, the error and empty states, and motion. */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRuns } from "../src/frontend/historyGroups";
import { CLOCK, EXPIRED, MOC23, C1_ONLY, MOC26, MOC33, NO_MAP, PASS } from "./ui-panel-fixtures";

const bridge = vi.hoisted(() => ({
  invoke: vi.fn(),
  requestJira: vi.fn(),
  open: vi.fn(),
  on: vi.fn(() => Promise.resolve({ unsubscribe: () => undefined })),
  getContext: vi.fn(() => Promise.resolve({ extension: { issue: { key: "MOC-23" } } })),
}));
vi.mock("@forge/bridge", () => ({
  invoke: bridge.invoke,
  requestJira: bridge.requestJira,
  router: { open: bridge.open, navigate: bridge.open },
  events: { on: bridge.on },
  view: { getContext: bridge.getContext },
}));

import { Panel } from "../ui/src/screens/Panel";
import { useVerdictMotion } from "../ui/src/useVerdictMotion";

/** getPanel answers with `data`; equipmentHistory with nothing found. */
function answer(data: unknown, extra: Record<string, (p: unknown) => unknown> = {}) {
  bridge.invoke.mockImplementation((key: string, payload: unknown) => {
    if (key === "getPanel") return Promise.resolve(data);
    if (key === "equipmentHistory") return Promise.resolve({ incidents: [], changes: [], pages: [] });
    if (extra[key]) return extra[key]!(payload);
    return Promise.resolve({});
  });
}

beforeEach(() => {
  bridge.invoke.mockReset();
  bridge.requestJira.mockReset();
  sessionStorage.clear();
});
afterEach(cleanup);

describe("Panel: verdicts", () => {
  it("MOC-23: Blocked lit, the headline, the cloud on E-101, REFUSED and the overshoot", async () => {
    const d = MOC23();
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    expect(await screen.findByText(d.assessment!.headline)).toBeTruthy();
    expect(container.querySelector('[aria-current="true"]')!.textContent).toBe("Blocked");
    expect(container.querySelector('[data-tag="E-101"] .cloud')).not.toBeNull();
    expect(container.textContent).toContain("REFUSED");
    expect(container.textContent).toContain("over by 0.80 barg");
    expect(container.textContent).toContain(`Next: ${d.next}`);
  });

  it("MOC-33: the B7 stack-up with MOC-26 as a chip and the joint reading", async () => {
    const d = MOC33();
    const joint = d.assessment!.limits.find((l) => l.checkId === "B7")!;
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".stackup .chip")!.textContent).toBe("MOC-26");
    expect(container.querySelector(".stackup")!.textContent).toContain(`${joint.value.toFixed(2)} ${joint.unit}`);
    expect(joint.value.toFixed(2)).toBe("10.24");
  });

  it("MOC-33: says in words why a path of passing items is refused, and puts no joint value on one item", async () => {
    const d = MOC33();
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".path-line")!.textContent).toBe(d.map!.line);
    expect(d.map!.line).toContain("Together with MOC-26");
    expect(container.querySelector(".callout")).toBeNull();
  });

  it("the stamp names the check that set the status (C1), not the governing limit's (C2) when that one passed", async () => {
    const d = C1_ONLY();
    expect(d.assessment!.checks.find((c) => c.checkId === "C2")!.status).toBe("PASS");
    expect(d.assessment!.status).toBe("NEEDS_MOC");
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".stamp")!.textContent).toBe("MOC REVIEWREPLACEMENT IN KIND");
    expect(container.textContent).toContain("5.20 barg headroom");
  });

  it("MOC-26: C2 asks for the review itself, close to the limit, so the stamp names C2 and nothing is red", async () => {
    const d = MOC26();
    expect(d.assessment!.checks.find((c) => c.checkId === "C2")!.status).toBe("NEEDS_MOC");
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".stamp")!.textContent).toBe("MOC REVIEWPUMP SHUTOFF PRESSURE");
    expect(container.textContent).toContain("0.16 barg headroom");
    expect(container.querySelector(".workings .refused")).toBeNull();
  });

  it("a BLOCK from a check with no limit (C4) leaves the governing check's within line black", async () => {
    const d = EXPIRED();
    expect(d.assessment!.status).toBe("BLOCK");
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".sheet-workings .refused")).toBeNull();
    expect(container.querySelector(".stamp")!.textContent).toContain("TEMPORARY-CHANGE CLOCK");
  });

  it("the sheet's revision mark and the table's newest entry carry the same number", async () => {
    const d = MOC23();
    const first = d.history![0]!;
    d.history = [first, { ...first, id: "b" }, { ...first, id: "c", formulas: "C2-0.9.0" }];
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    const n = groupRuns(d.history).length;
    expect(container.querySelector(".sheet-mark")!.textContent).toBe(`REV ${n}`);
    expect(container.querySelector(".revs > li .rev-no")!.textContent).toBe(String(n));
  });

  it("PASS: nothing lit, no stamp", async () => {
    const d = PASS();
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
    expect(container.querySelector(".stamp")).toBeNull();
  });

  it("NEEDS_DATA with no map: no drawing, and the next step is the main line", async () => {
    const d = NO_MAP();
    answer(d);
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".path-svg")).toBeNull();
    expect(container.querySelector(".dim")).toBeNull();
    expect(container.querySelector(".sheet-main")!.textContent).toBe(d.next);
  });

  it("C4 clock with no limits renders without a strip or a crash", async () => {
    const d = CLOCK();
    answer(d);
    const { container } = render(<Panel mode="context" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".dim")).toBeNull();
    expect(container.textContent).toContain("REFUSED");
  });

  it("context mode folds the workings behind Show the maths", async () => {
    const d = MOC23();
    answer(d);
    const { container } = render(<Panel mode="context" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".workings")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the maths" }));
    expect(container.querySelector(".workings")).not.toBeNull();
  });
});

describe("Panel: failures and empty states", () => {
  it("shows the backend's error text and a Retry button", async () => {
    answer({ error: "The plant register could not be read" });
    render(<Panel mode="panel" />);
    expect(await screen.findByText("The plant register could not be read")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("keeps the last verdict when Re-check fails, and says so", async () => {
    const d = MOC23();
    answer(d, { recheck: () => Promise.reject(new Error("network down")) });
    render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-check" }));
    });
    await waitFor(() => expect(screen.getByText(/The re-check could not run/)).toBeTruthy());
    expect(screen.getByText(d.assessment!.headline)).toBeTruthy();
  });

  it("offers Propose a change when no change is recorded", async () => {
    answer({ equipment: [], history: [] });
    bridge.requestJira.mockResolvedValue({ ok: true, json: () => Promise.resolve({ fields: { summary: "Raise P-101 speed", issuetype: { name: "Task" } } }) });
    render(<Panel mode="panel" />);
    expect(await screen.findByText("No plant change recorded")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose a change" })).toBeTruthy();
  });

  it("says an incident is not a change", async () => {
    answer({ equipment: [], history: [] });
    bridge.requestJira.mockResolvedValue({ ok: true, json: () => Promise.resolve({ fields: { summary: "P-101 tripped", issuetype: { name: "Incident" } } }) });
    render(<Panel mode="panel" />);
    expect(await screen.findByText("An incident, not a change")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record a change here anyway" })).toBeTruthy();
  });
});

describe("Panel: motion", () => {
  it("draws a verdict already seen at once, and Re-check replays it", async () => {
    const d = MOC23();
    const key = `${d.history![0]!.changeHash}:${d.assessment!.status}`;
    sessionStorage.setItem("margin.motion.seen", JSON.stringify([key]));
    answer(d, { recheck: () => Promise.resolve(MOC23()) });
    const { container } = render(<Panel mode="panel" />);
    await screen.findByText(d.assessment!.headline);
    expect(container.querySelector(".stamp-in")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-check" }));
    });
    await waitFor(() => expect(container.querySelector(".stamp-in")).not.toBeNull());
    expect(container.querySelector(".dim-animate")).not.toBeNull();
  });
});

describe("useVerdictMotion", () => {
  it("plays once per verdict key", () => {
    const first = renderHook(() => useVerdictMotion("hash-1:BLOCK"));
    expect(first.result.current).toBe(true);
    first.unmount();
    const second = renderHook(() => useVerdictMotion("hash-1:BLOCK"));
    expect(second.result.current).toBe(false);
    second.unmount();
    expect(renderHook(() => useVerdictMotion("hash-2:BLOCK")).result.current).toBe(true);
  });
});
