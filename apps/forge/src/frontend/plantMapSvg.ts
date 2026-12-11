/**
 * The plant map as an SVG picture: pure, no Forge imports, so it is unit
 * tested and the panel only shows it. It draws what backend/core/plantMap.ts
 * built and nothing more: no number is worked out here, and every coloured
 * node also carries its decision in words, so colour is never the only signal.
 *
 * The colours are the panel's four status lozenge colours (look.ts): red for
 * BLOCK, orange for NEEDS_DATA, blue for NEEDS_MOC, green for PASS, and grey
 * for a node no check decided on. The failing chain is red and bold.
 */

export type MapTone = "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA" | "NEUTRAL";

export interface MapValue {
  name: string;
  value: string;
  unit: string;
  source?: "VENDOR" | "DATASHEET" | "ESTIMATE" | "USER" | "CONSTANT";
  ref?: string;
}

export interface MapNode {
  tag: string;
  kind: string;
  column: 0 | 1 | 2;
  row: number;
  tone: MapTone;
  failing: boolean;
  word?: string;
  lines: string[];
  inputs: MapValue[];
  from: string;
}

export interface MapEdge {
  from: string;
  to: string;
  kind: "flow" | "relief";
  failing: boolean;
}

export interface PlantMap {
  checkId: string;
  title: string;
  nodes: MapNode[];
  edges: MapEdge[];
  line: string;
}

/** Stroke, text and fill for each tone: Atlassian design token values, light theme. */
export const TONE_COLOR: Record<MapTone, { stroke: string; text: string; fill: string }> = {
  BLOCK: { stroke: "#C9372C", text: "#AE2E24", fill: "#FFECEB" },
  NEEDS_DATA: { stroke: "#E06C00", text: "#A54800", fill: "#FFF7D6" },
  NEEDS_MOC: { stroke: "#1D7AFC", text: "#0055CC", fill: "#E9F2FF" },
  PASS: { stroke: "#22A06B", text: "#216E4E", fill: "#DCFFF1" },
  NEUTRAL: { stroke: "#8590A2", text: "#44546F", fill: "#F7F8F9" },
};

const ROW_H = 132;
const TOP = 46;
const FONT = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Escapes text for an SVG text node or attribute: tags come from the register, so never trusted. */
export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The equipment symbol, centred on (x, y). */
function symbol(kind: string, x: number, y: number, stroke: string, fill: string, width: number): string {
  const s = `stroke="${stroke}" stroke-width="${width}" fill="${fill}"`;
  const line = `stroke="${stroke}" stroke-width="${width}" fill="none"`;
  switch (kind) {
    case "pump":
      return (
        `<circle cx="${x}" cy="${y}" r="20" ${s}/>` +
        `<path d="M${x} ${y - 20} H${x + 30} V${y - 10} H${x + 17}" ${line}/>` +
        `<path d="M${x - 16} ${y + 26} H${x + 16} L${x + 10} ${y + 16} H${x - 10} Z" ${s}/>`
      );
    case "exchanger":
      return (
        `<circle cx="${x}" cy="${y}" r="22" ${s}/>` +
        `<path d="M${x - 30} ${y + 6} H${x - 11} L${x - 5} ${y - 9} L${x + 3} ${y + 9} L${x + 10} ${y - 6} H${x + 30}" ${line}/>`
      );
    case "vessel":
      return `<rect x="${x - 16}" y="${y - 26}" width="32" height="52" rx="16" ${s}/>`;
    case "psv":
      return (
        `<path d="M${x - 18} ${y - 10} V${y + 10} L${x} ${y} Z" ${s}/>` +
        `<path d="M${x - 10} ${y + 18} H${x + 10} L${x} ${y} Z" ${s}/>` +
        `<path d="M${x} ${y} V${y - 6} L${x - 6} ${y - 9} L${x + 6} ${y - 13} L${x - 6} ${y - 17} L${x + 6} ${y - 21} L${x} ${y - 24}" ${line}/>`
      );
    case "line":
      return (
        `<path d="M${x - 46} ${y} H${x + 46}" stroke="${stroke}" stroke-width="${width + 4}" fill="none"/>` +
        [x - 46, x + 46]
          .map((vx) => `<path d="M${vx - 9} ${y - 8} V${y + 8} L${vx + 9} ${y - 8} V${y + 8} Z" ${s}/>`)
          .join("")
      );
    default:
      return `<rect x="${x - 20}" y="${y - 20}" width="40" height="40" rx="4" stroke-dasharray="4 3" ${s}/>`;
  }
}

/** Where an edge leaves or joins a symbol, by kind. */
function port(kind: string, x: number, y: number, side: "out" | "in"): [number, number] {
  if (side === "out") return kind === "pump" ? [x + 30, y - 15] : [x + 30, y];
  if (kind === "psv") return [x - 18, y];
  return [x - 30, y];
}

export interface MapPicture {
  svg: string;
  dataUri: string;
  alt: string;
  width: number;
  height: number;
}

/** The picture, its data URI for UI Kit's Image, and a text alternative that says everything it shows. */
export function plantMapSvg(map: PlantMap): MapPicture {
  const cols = Math.max(...map.nodes.map((n) => n.column)) + 1;
  const rows = Math.max(...map.nodes.map((n) => n.row)) + 1;
  const width = Math.max(360, 225 * cols);
  const height = rows * ROW_H + 12;
  const colX = (c: number) => Math.round((width / cols) * (c + 0.5));
  const rowY = (r: number) => TOP + r * ROW_H;
  const at = new Map(map.nodes.map((n) => [n.tag, n]));

  const edges = map.edges
    .map((e) => {
      const a = at.get(e.from);
      const b = at.get(e.to);
      if (!a || !b) return "";
      const [x1, y1] = port(a.kind, colX(a.column), rowY(a.row), "out");
      const [x2, y2] = port(b.kind, colX(b.column), rowY(b.row), "in");
      const mid = Math.round((x1 + x2) / 2);
      const color = e.failing ? TONE_COLOR.BLOCK.stroke : TONE_COLOR.NEUTRAL.stroke;
      const dash = e.kind === "relief" ? ` stroke-dasharray="6 4"` : "";
      const w = e.failing ? 4 : 2;
      return (
        `<path d="M${x1} ${y1} H${mid} V${y2} H${x2 - 6}" stroke="${color}" stroke-width="${w}" fill="none"${dash}/>` +
        `<path d="M${x2 - 8} ${y2 - 5} L${x2} ${y2} L${x2 - 8} ${y2 + 5} Z" fill="${color}"/>`
      );
    })
    .join("");

  const nodes = map.nodes
    .map((n) => {
      const x = colX(n.column);
      const y = rowY(n.row);
      const c = TONE_COLOR[n.tone];
      const parts = [symbol(n.kind, x, y, c.stroke, c.fill, n.failing ? 3.5 : 2)];
      let ty = y + 46;
      parts.push(
        `<text x="${x}" y="${ty}" text-anchor="middle" font-size="15" font-weight="700" fill="#172B4D">${esc(n.tag)}</text>`,
      );
      if (n.word) {
        ty += 16;
        parts.push(
          `<text x="${x}" y="${ty}" text-anchor="middle" font-size="11" font-weight="700" letter-spacing="0.5" fill="${c.text}">${esc(n.word)}</text>`,
        );
      }
      for (const l of n.lines) {
        ty += 15;
        parts.push(
          `<text x="${x}" y="${ty}" text-anchor="middle" font-size="12" font-weight="${n.failing ? 700 : 400}" fill="${n.failing ? c.text : "#44546F"}">${esc(l)}</text>`,
        );
      }
      return `<g>${parts.join("")}</g>`;
    })
    .join("");

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">` +
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="#FFFFFF" stroke="#DCDFE4"/>` +
    edges +
    nodes +
    `</svg>`;

  const say = (n: MapNode) => `${n.tag} (${[n.word, ...n.lines].filter(Boolean).join(", ")})`;
  const alt = `${map.title}: ${map.nodes.map(say).join("; ")}. ${map.line}`;
  return { svg, dataUri: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt, width, height };
}

/** One line for a node's tooltip: the tag, the decision and its numbers. */
export const nodeSummary = (n: MapNode) => [n.tag, n.word, ...n.lines].filter(Boolean).join(" · ");
