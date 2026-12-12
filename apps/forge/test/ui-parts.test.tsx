// @vitest-environment jsdom
/** The shared Custom UI parts: annunciator, status mark, limit bar, button. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Annunciator } from "../ui/src/parts/Annunciator";
import { Button } from "../ui/src/parts/Button";
import { LimitBar } from "../ui/src/parts/LimitBar";
import { Sheet } from "../ui/src/parts/Sheet";
import { StatusMark } from "../ui/src/parts/StatusMark";
import type { Status } from "../ui/src/types";

afterEach(cleanup);

const OVER = { value: 10.8, limit: 10, exceeded: true, checkId: "C2", unit: "barg", name: "E-101 design pressure" };

describe("Annunciator", () => {
  it("lights only Blocked for BLOCK", () => {
    const { container } = render(<Annunciator status="BLOCK" />);
    const lit = container.querySelectorAll('[aria-current="true"]');
    expect(lit).toHaveLength(1);
    expect(lit[0]!.textContent).toBe("Blocked");
  });

  it("lights nothing for PASS, and names the Within cell", () => {
    const { container } = render(<Annunciator status="PASS" />);
    expect(container.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
    expect(screen.getByLabelText("Within limits")).toBeTruthy();
  });

  it("lights Review for NEEDS_MOC, which Jira lets through to review", () => {
    const { container } = render(<Annunciator status="NEEDS_MOC" />);
    expect(container.querySelector('[aria-current="true"]')!.textContent).toBe("Review");
  });

  it("lights Blocked for NEEDS_DATA, which Jira refuses like BLOCK", () => {
    const { container } = render(<Annunciator status="NEEDS_DATA" />);
    const lit = container.querySelector('[aria-current="true"]')!;
    expect(lit.textContent).toBe("Blocked");
    expect(lit.className).toContain("ann-NEEDS_DATA");
  });

  it("lights nothing with no verdict", () => {
    const { container } = render(<Annunciator status={null} />);
    expect(container.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
  });
});

describe("StatusMark", () => {
  const SHAPES: Record<Status, string> = { BLOCK: "square", NEEDS_DATA: "diamond", NEEDS_MOC: "triangle", PASS: "check" };
  const WORDS: Record<Status, string> = { BLOCK: "Blocked", NEEDS_DATA: "Data needed", NEEDS_MOC: "MOC review", PASS: "Within limits" };
  for (const s of Object.keys(SHAPES) as Status[]) {
    it(`draws ${s} as a ${SHAPES[s]} with its word`, () => {
      const { container } = render(<StatusMark status={s} />);
      expect(container.querySelector("[data-shape]")!.getAttribute("data-shape")).toBe(SHAPES[s]);
      expect(container.textContent).toContain(WORDS[s]);
    });
  }
});

describe("LimitBar", () => {
  it("draws a red overshoot with the hatch", () => {
    const { container } = render(<LimitBar line={OVER} />);
    expect(container.textContent).toContain("over by 0.80 barg");
    expect(container.querySelector(".hatch")).not.toBeNull();
    expect(container.querySelector('[role="img"]')!.getAttribute("aria-label")).toContain("over by 0.80 barg");
  });

  it("draws no hatch when a relief valve carries the overshoot", () => {
    const { container } = render(<LimitBar line={{ ...OVER, carriedBy: "PSV-101" }} />);
    expect(container.querySelector(".hatch")).toBeNull();
    expect(container.textContent).toContain("RELIEF CARRIES IT");
  });
});

describe("Button and Sheet", () => {
  it("is disabled and says so while busy", () => {
    render(<Button kind="primary" busy>Re-check</Button>);
    const b = screen.getByRole("button") as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.textContent).toBe("Working…");
  });

  it("titles the sheet and prints its mark", () => {
    const { container } = render(
      <Sheet title="Pressure path" mark="REV 3">
        <p>body</p>
      </Sheet>,
    );
    expect(container.textContent).toContain("Pressure path");
    expect(container.textContent).toContain("REV 3");
  });
});
