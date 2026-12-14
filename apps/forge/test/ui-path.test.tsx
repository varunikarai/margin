// @vitest-environment jsdom
/**
 * The path drawing: the plant map the panel already gets, drawn as P&ID symbols. The MOC-23 map
 * comes from the real engine on the demo plant (P-101 260 mm, BLOCK), not a hand-written fixture.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMap } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import { PathDrawing } from "../ui/src/parts/PathDrawing";
import type { PlantMap } from "../ui/src/types";

afterEach(cleanup);

const plant = loadPlant();
const mapOf = (slot: string) =>
  plantMap(checkRaw("MOC-23", DEMO_CHANGES.find((d) => d.slot === slot)!.change, plant, new Date("2026-12-11T00:00:00Z")), plant) as PlantMap;
const MOC23 = mapOf("change-1");

/** The MOC-23 map fanned out to seven items in column 1, each with its relief valve: a layout fixture. */
const wide = (): PlantMap => {
  const [pump, item, psv] = MOC23.nodes as [PlantMap["nodes"][number], PlantMap["nodes"][number], PlantMap["nodes"][number]];
  const nodes = [pump];
  const edges: PlantMap["edges"] = [];
  for (let r = 0; r < 7; r++) {
    nodes.push({ ...item, tag: `E-90${r}-LONG-TAG-NAME`, row: r });
    nodes.push({ ...psv, tag: `PSV-90${r}`, row: r });
    edges.push({ from: pump.tag, to: `E-90${r}-LONG-TAG-NAME`, kind: "flow", failing: false });
    edges.push({ from: `E-90${r}-LONG-TAG-NAME`, to: `PSV-90${r}`, kind: "relief", failing: false });
  }
  return { ...MOC23, nodes, edges };
};

describe("PathDrawing", () => {
  it("draws P-101 → E-101 → PSV-101 with the cloud on the governing item", () => {
    const { container } = render(<PathDrawing map={MOC23} governingTag="E-101" value="10.80 barg" animate={false} />);
    expect([...container.querySelectorAll("[data-tag]")].map((g) => g.getAttribute("data-tag"))).toEqual(["P-101", "E-101", "PSV-101"]);
    expect(container.querySelector('[data-tag="E-101"] .cloud')).not.toBeNull();
    expect(container.querySelector('[data-tag="P-101"] .cloud')).toBeNull();
    expect(container.textContent).toContain("10.80 barg");
  });

  it("labels the drawing with the map's own line", () => {
    const { container } = render(<PathDrawing map={MOC23} animate={false} />);
    const svg = container.querySelector('svg[role="img"]')!;
    expect(svg.getAttribute("aria-label")).toBe(MOC23.line);
    expect(svg.getAttribute("viewBox")!.split(" ")[2]).toBe("364");
  });

  it("draws four column-1 items of seven and says +3 more", () => {
    const { container } = render(<PathDrawing map={wide()} animate={false} />);
    const items = [...container.querySelectorAll("[data-tag]")].filter((g) => g.getAttribute("data-tag")!.startsWith("E-90"));
    expect(items).toHaveLength(4);
    expect(container.textContent).toContain("+3 more");
  });

  it("keeps a failing item that the register lists after four others", () => {
    const e101 = plant.find((e) => e.tag === "E-101")!;
    const extra = ["E-911", "E-912", "E-913", "E-914"].map((tag) => ({
      ...e101,
      tag,
      design: { ...e101.design, designPressure: { ...e101.design["designPressure"]!, value: 16 } },
    }));
    const wider = [...plant.map((e) => (e.tag === "P-101" ? { ...e, downstream: [...extra.map((x) => x.tag), ...e.downstream!] } : e)), ...extra];
    const change = DEMO_CHANGES.find((d) => d.slot === "change-1")!.change;
    const map = plantMap(checkRaw("MOC-23", change, wider, new Date("2026-12-11T00:00:00Z")), wider) as PlantMap;
    const { container } = render(<PathDrawing map={map} governingTag="E-101" value="10.80 barg" animate={false} />);
    const items = [...container.querySelectorAll("[data-tag]")].map((g) => g.getAttribute("data-tag")).filter((t) => t!.startsWith("E-"));
    expect(items).toEqual(["E-911", "E-912", "E-913", "E-101"]);
    expect(container.querySelector('[data-tag="E-101"] .cloud')).not.toBeNull();
    expect(container.textContent).toContain("+1 more");
    cleanup();
    // The explorer gives no governing tag when the limit is another check's: the worst still shows.
    const bare = render(<PathDrawing map={map} animate={false} />).container;
    expect(bare.querySelector('[data-tag="E-101"]')).not.toBeNull();
  });

  it("draws the final state at once when not animating", () => {
    const { container } = render(<PathDrawing map={MOC23} governingTag="E-101" animate={false} />);
    expect(container.querySelector(".ink")).toBeNull();
  });

  it("inks the path in when animating", () => {
    const { container } = render(<PathDrawing map={MOC23} governingTag="E-101" animate />);
    expect(container.querySelector(".ink")).not.toBeNull();
  });

  it("puts a focusable button on each node when onNode is given", () => {
    const onNode = vi.fn();
    render(<PathDrawing map={MOC23} animate={false} onNode={onNode} />);
    fireEvent.click(screen.getByRole("button", { name: "Inputs for E-101" }));
    expect(onNode).toHaveBeenCalledWith("E-101");
  });
});
