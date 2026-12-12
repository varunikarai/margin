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

/** Where each node sits: its symbol's centre, and where its text block starts and how it is aligned. */
interface Place {
  x: number;
  y: number;
  tx: number;
  ty: number;
  anchor: "middle" | "start";
}

const COMPACT_W = 340;
const SLOT_H = 88;

/**
 * The picture, its data URI for UI Kit's Image, and a text alternative that says everything it shows.
 *
 * Wide (the issue panel): left to right, pump → items → relief valves, text under each symbol.
 * Compact (the narrow context panel): the same nodes stacked top to bottom, text beside each
 * symbol, so the picture is drawn near its own size and the labels stay readable. A one-node map
 * is drawn wide in both.
 */
export function plantMapSvg(map: PlantMap, opts: { compact?: boolean } = {}): MapPicture {
  const cols = Math.max(...map.nodes.map((n) => n.column)) + 1;
  const rows = Math.max(...map.nodes.map((n) => n.row)) + 1;
  const compact = opts.compact === true && cols > 1;
  const place = new Map<string, Place>();
  let width: number;
  let height: number;
  if (compact) {
    // Pump first, then each item followed by its relief valve, indented under it.
    const order = [...map.nodes].sort((a, b) => (a.column === 0 ? -1 : b.column === 0 ? 1 : a.row - b.row || a.column - b.column));
    order.forEach((n, k) => {
      const x = n.column === 2 ? 76 : 50;
      place.set(n.tag, { x, y: 44 + k * SLOT_H, tx: x + 44, ty: 44 + k * SLOT_H - 12, anchor: "start" });
    });
    width = COMPACT_W;
    height = order.length * SLOT_H + 6;
  } else {
    width = Math.max(360, 225 * cols);
    height = rows * ROW_H + 12;
    for (const n of map.nodes) {
      const x = Math.round((width / cols) * (n.column + 0.5));
      const y = TOP + n.row * ROW_H;
      place.set(n.tag, { x, y, tx: x, ty: y + 46, anchor: "middle" });
    }
  }
  const at = new Map(map.nodes.map((n) => [n.tag, n]));

  const edges = map.edges
    .map((e) => {
      const a = at.get(e.from);
      const b = at.get(e.to);
      const pa = place.get(e.from);
      const pb = place.get(e.to);
      if (!a || !b || !pa || !pb) return "";
      const color = e.failing ? TONE_COLOR.BLOCK.stroke : TONE_COLOR.NEUTRAL.stroke;
      const dash = e.kind === "relief" ? ` stroke-dasharray="6 4"` : "";
      const w = e.failing ? 4 : 2;
      const [x2, y2] = port(b.kind, pb.x, pb.y, "in");
      let d: string;
      if (compact) {
        // Down from under the upper symbol, then across into the lower one.
        const down = e.kind === "flow" ? 14 : pa.x;
        d = e.kind === "flow" ? `M${pa.x - 20} ${pa.y + 10} H${down} V${y2} H${x2 - 6}` : `M${pa.x} ${pa.y + 24} V${y2} H${x2 - 6}`;
      } else {
        const [x1, y1] = port(a.kind, pa.x, pa.y, "out");
        const mid = Math.round((x1 + x2) / 2);
        d = `M${x1} ${y1} H${mid} V${y2} H${x2 - 6}`;
      }
      return (
        `<path d="${d}" stroke="${color}" stroke-width="${w}" fill="none"${dash}/>` +
        `<path d="M${x2 - 8} ${y2 - 5} L${x2} ${y2} L${x2 - 8} ${y2 + 5} Z" fill="${color}"/>`
      );
    })
    .join("");

  const nodes = map.nodes
    .map((n) => {
      const p = place.get(n.tag)!;
      const c = TONE_COLOR[n.tone];
      const parts = [symbol(n.kind, p.x, p.y, c.stroke, c.fill, n.failing ? 3.5 : 2)];
      const text = (y: number, size: number, weight: number, fill: string, body: string, extra = "") =>
        `<text x="${p.tx}" y="${y}" text-anchor="${p.anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}"${extra}>${esc(body)}</text>`;
      let ty = p.ty;
      parts.push(text(ty, 15, 700, "#172B4D", n.tag));
      if (n.word) {
        ty += 16;
        parts.push(text(ty, 11, 700, c.text, n.word, ' letter-spacing="0.5"'));
      }
      for (const l of n.lines) {
        ty += 15;
        parts.push(text(ty, 12, n.failing ? 700 : 400, n.failing ? c.text : "#44546F", l));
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
