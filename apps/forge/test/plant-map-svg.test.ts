/**
 * The plant map picture: labels in text, the failing chain red and bold, the
 * rest in its own colour, tags escaped, and a text alternative that says it all.
 */
import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { plantMap } from "../backend/core/plantMap.ts";
import { checkRaw } from "../backend/core/run.ts";
import { TONE_COLOR, esc, nodeSummary, plantMapSvg, type PlantMap } from "../src/frontend/plantMapSvg.ts";

const plant = loadPlant();
const NOW = new Date("2026-12-11T00:00:00Z");
const mapOf = (slot: string) =>
  plantMap(checkRaw("MOC-13", DEMO_CHANGES.find((d) => d.slot === slot)!.change, plant, NOW), plant) as PlantMap;

/** The <g> group drawn for one node, found by its tag text. */
const group = (svg: string, tag: string) => svg.split("<g>").find((g) => g.includes(`>${tag}</text>`))!;

describe("render: P-101 260 mm", () => {
  const pic = plantMapSvg(mapOf("change-1"));

  it("writes every tag, decision and number as text", () => {
    for (const text of ["P-101", "E-101", "PSV-101", "EXCEEDED", "BASIS INVALID", "design 10.00 barg", "shutoff 10.80 barg (estimate)", "set 10.00 barg"]) {
      expect(pic.svg).toContain(`>${text}</text>`);
    }
  });

  it("draws the failing chain red and bold", () => {
    const e101 = group(pic.svg, "E-101");
    expect(e101).toContain(`stroke="${TONE_COLOR.BLOCK.stroke}" stroke-width="3.5"`);
    expect(e101).toContain('font-weight="700"');
    const flow = pic.svg.slice(0, pic.svg.indexOf("<g>"));
    expect(flow).toContain(`stroke="${TONE_COLOR.BLOCK.stroke}" stroke-width="4"`);
  });

  it("is a data URI UI Kit's Image can show, with a text alternative", () => {
    expect(pic.dataUri.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);
    expect(decodeURIComponent(pic.dataUri.slice(pic.dataUri.indexOf(",") + 1))).toBe(pic.svg);
    expect(pic.alt).toContain("E-101 (EXCEEDED, design 10.00 barg)");
    expect(pic.alt).toContain("P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg.");
    expect(pic.width).toBeLessThanOrEqual(680);
  });
});

describe("render: P-102 all clear", () => {
  it("draws E-102 green, PSV-102 grey, and no red anywhere", () => {
    const pic = plantMapSvg(mapOf("change-2"));
    expect(group(pic.svg, "E-102")).toContain(`stroke="${TONE_COLOR.PASS.stroke}"`);
    expect(group(pic.svg, "E-102")).toContain(">WITHIN</text>");
    expect(group(pic.svg, "PSV-102")).toContain(`stroke="${TONE_COLOR.NEUTRAL.stroke}"`);
    expect(pic.svg).not.toContain(TONE_COLOR.BLOCK.stroke);
  });
});

describe("render: NEEDS_DATA and a closed-in line", () => {
  it("draws P-101 245 mm in orange with NOT CONFIRMED in words", () => {
    const pic = plantMapSvg(mapOf("change-6"));
    expect(group(pic.svg, "E-101")).toContain(`stroke="${TONE_COLOR.NEEDS_DATA.stroke}"`);
    expect(group(pic.svg, "E-101")).toContain(">NOT CONFIRMED</text>");
  });

  it("draws L-101 alone, in one column", () => {
    const pic = plantMapSvg(mapOf("change-7"));
    expect(pic.width).toBe(360);
    expect(pic.svg).toContain(">closed in, warmed: 36.82 barg</text>");
  });
});

describe("render: text from the register is never markup", () => {
  it("escapes a tag", () => {
    const m = mapOf("change-2");
    m.nodes[1]!.tag = `E-1<script>"x"&`;
    const pic = plantMapSvg(m);
    expect(pic.svg).not.toContain("<script>");
    expect(pic.svg).toContain(esc(`E-1<script>"x"&`));
    expect(nodeSummary(m.nodes[0]!)).toBe("P-102 · PASS · impeller 260 mm · shutoff 10.80 barg (estimate)");
  });
});

describe("render: the narrow context panel", () => {
  // Found by hand on MOC-23 in the context panel: the wide picture shrank to about half size and
  // its 12px labels read at about 7px. The compact layout stacks the nodes so it is drawn near size.
  it("stacks the nodes in a picture no wider than the panel, same labels", () => {
    const wide = plantMapSvg(mapOf("change-1"));
    const narrow = plantMapSvg(mapOf("change-1"), { compact: true });
    expect(narrow.width).toBeLessThanOrEqual(340);
    expect(narrow.height).toBeGreaterThan(wide.height);
    for (const text of ["P-101", "E-101", "PSV-101", "EXCEEDED", "BASIS INVALID", "design 10.00 barg", "shutoff 10.80 barg (estimate)"]) {
      expect(narrow.svg).toContain(`>${text}</text>`);
    }
    expect(narrow.alt).toBe(wide.alt);
  });

  it("keeps a one-node map in its own layout", () => {
    expect(plantMapSvg(mapOf("change-7"), { compact: true }).svg).toBe(plantMapSvg(mapOf("change-7")).svg);
  });
});
