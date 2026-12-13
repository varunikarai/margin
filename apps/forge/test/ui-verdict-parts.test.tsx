// @vitest-environment jsdom
/** The verdict parts: the governing limit, the dimension strip, the workings, the stamp and the B7 stack-up. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DimensionStrip } from "../ui/src/parts/DimensionStrip";
import { governing } from "../ui/src/parts/governing";
import { StackUp } from "../ui/src/parts/StackUp";
import { Stamp } from "../ui/src/parts/Stamp";
import { Workings } from "../ui/src/parts/Workings";
import type { Assessment, LimitLine } from "../ui/src/types";

afterEach(cleanup);

const line = (value: number, limit: number, extra: Partial<LimitLine> = {}): LimitLine => ({
  checkId: "C2",
  name: "E-101 design pressure",
  value,
  limit,
  unit: "barg",
  exceeded: value > limit,
  ...extra,
});
const assessment = (limits: LimitLine[]): Assessment => ({
  status: "BLOCK",
  allowed: false,
  headline: "h",
  limits,
  checks: [{ checkId: "C2", status: "BLOCK", arithmetic: [], notes: [], estimate: false, formulaVersion: "C2-1.3.1" }],
  engineVersion: "x",
  computedAt: "2026-12-12T00:00:00Z",
});

describe("governing", () => {
  it("takes the first line over its limit", () => {
    const g = governing(assessment([line(10.8, 10), line(9, 10)]));
    expect(g).toMatchObject({ value: 10.8, limit: 10, exceeded: true });
    expect(g!.check).toEqual({ status: "BLOCK", estimate: false });
  });

  it("with none over, takes the line with the least headroom", () => {
    expect(governing(assessment([line(9, 10), line(9.9, 10)]))).toMatchObject({ value: 9.9 });
  });

  it("is null when nothing was compared with a limit", () => {
    expect(governing(assessment([]))).toBeNull();
  });
});

describe("Stamp", () => {
  it("says REFUSED and the check's name for BLOCK", () => {
    const { container } = render(<Stamp status="BLOCK" checkId="C2" />);
    expect(container.textContent).toContain("REFUSED");
    expect(container.textContent).toContain("PUMP SHUTOFF PRESSURE");
  });

  it("says MOC REVIEW and DATA NEEDED for the other two", () => {
    expect(render(<Stamp status="NEEDS_MOC" checkId="C1" />).container.textContent).toContain("MOC REVIEW");
    expect(render(<Stamp status="NEEDS_DATA" checkId="C2" />).container.textContent).toContain("DATA NEEDED");
  });

  it("draws no stamp for PASS", () => {
    expect(render(<Stamp status="PASS" checkId="C2" />).container.innerHTML).toBe("");
  });
});

describe("DimensionStrip", () => {
  it("dimensions a red overshoot with the hatch", () => {
    const { container } = render(<DimensionStrip line={line(10.8, 10)} animate={false} />);
    expect(container.textContent).toContain("over by 0.80 barg");
    expect(container.querySelector(".hatch")).not.toBeNull();
    // The stylesheet's amber fill for .dim-over would beat an SVG fill attribute; the hatch is set as a style.
    expect((container.querySelector(".hatch") as SVGElement).style.fill).toMatch(/^url\(/);
  });

  it("writes the margin as wrapping text, not SVG text that a narrow panel clips", () => {
    const { container } = render(<DimensionStrip line={line(10.8, 10)} check={{ status: "BLOCK", estimate: true }} animate={false} />);
    expect(container.querySelector("svg")!.textContent).not.toContain("over by");
    expect(container.querySelector(".dim-margin")!.tagName).toBe("P");
  });

  it("dimensions headroom with no hatch", () => {
    const { container } = render(<DimensionStrip line={line(9.42, 10)} animate={false} />);
    expect(container.textContent).toContain("0.58 barg headroom");
    expect(container.querySelector(".hatch")).toBeNull();
  });

  it("draws an overshoot a relief valve carries in amber, not red", () => {
    const { container } = render(<DimensionStrip line={line(10.8, 10, { carriedBy: "PSV-101" })} animate={false} />);
    expect(container.querySelector(".hatch")).toBeNull();
    expect(container.querySelector(".dim-carried")).not.toBeNull();
  });
});

describe("Workings", () => {
  it("marks only the last line refused", () => {
    const { container } = render(<Workings lines={["a", "b", "c"]} refused animate={false} />);
    const items = container.querySelectorAll("li");
    expect(items).toHaveLength(3);
    expect([...items].map((li) => li.classList.contains("refused"))).toEqual([false, false, true]);
  });

  it("marks the last line that decides, not a display-only line after it", () => {
    const lines = ["p_max = 10.7968 barg", "E-101 design pressure 10.0000 barg: 10.7968 barg ≥ limit → EXCEEDED", "P(exceed) = 92.9% [display only, verdict unchanged]"];
    const { container } = render(<Workings lines={lines} refused animate={false} />);
    expect([...container.querySelectorAll("li")].map((li) => li.classList.contains("refused"))).toEqual([false, true, false]);
  });

  it("marks the line with the refusing outcome when OK lines follow it", () => {
    const red = (lines: string[]) => {
      const { container } = render(<Workings lines={lines} refused animate={false} />);
      const marks = [...container.querySelectorAll("li")].map((li) => li.classList.contains("refused"));
      cleanup();
      return marks;
    };
    // Two downstream items in register order: E-101 over, E-105 within.
    expect(red(["p_max = 10.80 barg", "E-101 design pressure 10.00 barg: 10.80 barg ≥ limit → EXCEEDED", "E-105 design pressure 16.00 barg: 10.80 barg < limit → OK"])).toEqual([false, true, false]);
    // The vendor head check decides; a within line follows.
    expect(red(["vendor head: differs by 12% > 10% → vendor value unconfirmed", "E-101 design pressure 10.00 barg: 9.40 barg < limit → OK"])).toEqual([true, false]);
  });

  it("marks nothing when not refused", () => {
    const { container } = render(<Workings lines={["a", "b"]} refused={false} animate={false} />);
    expect(container.querySelector(".refused")).toBeNull();
  });
});

describe("StackUp", () => {
  it("shows the joint value against the limit, the changes in force and the arithmetic", () => {
    const joint = line(10.24, 10, { checkId: "B7" });
    const { container } = render(<StackUp line={joint} keys={["MOC-26"]} arithmetic={["joint line 1", "joint line 2"]} animate={false} />);
    expect(container.querySelector(".chip")!.textContent).toBe("MOC-26");
    expect(container.textContent).toContain("10.24");
    expect(container.textContent).toContain("over by 0.24 barg");
    expect(container.textContent).toContain("joint line 2");
  });
});
