/**
 * The pressure path as an engineering drawing: the plant map the panel already gets
 * (backend/core/plantMap.ts) in P&ID symbols, with plantMap's own column/row layout
 * (0: the changed item, 1: what it feeds, 2: their relief valves). Nothing is computed here:
 * the tone, the failing chain and every word come from the map.
 *
 * Column 1 shows at most four items; the rest are counted as "+N more", so a long map keeps
 * the 364-unit sheet and never scrolls sideways. The governing item and the worst ones are
 * always among the four, in the register's order.
 */
import type { PlantMap } from "../types";
import { Symbol, boxOf, cloudPath, port } from "./symbols";
import "./path.css";

const W = 364;
const COL_X = [48, 182, 316] as const;
const TOP = 46;
const ROW_H = 90;
const MAX_ROWS = 4;
const MAX_TAG = 11;

const SEVERITY: Record<PlantMap["nodes"][number]["tone"], number> = { BLOCK: 0, NEEDS_DATA: 1, NEEDS_MOC: 2, PASS: 3, NEUTRAL: 4 };

const short = (tag: string) => (tag.length > MAX_TAG ? `${tag.slice(0, MAX_TAG - 1)}…` : tag);
const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;

export function PathDrawing({
  map,
  governingTag,
  value,
  animate,
  onNode,
}: {
  map: PlantMap;
  /** The item the governing limit belongs to: it gets the revision cloud (when failing) and the callout. */
  governingTag?: string;
  /** The governing value, as the caller already formatted it from gauge(): shown in the callout flag. */
  value?: string;
  animate: boolean;
  onNode?: (tag: string) => void;
}) {
  const itemRows = [...new Set(map.nodes.filter((n) => n.column === 1).map((n) => n.row))].sort((a, b) => a - b);
  const urgency = (row: number) =>
    Math.min(...map.nodes.filter((n) => n.column > 0 && n.row === row).map((n) => (n.tag === governingTag ? -1 : SEVERITY[n.tone])));
  const shownRows = [...itemRows].sort((a, b) => urgency(a) - urgency(b) || a - b).slice(0, MAX_ROWS).sort((a, b) => a - b);
  const more = map.nodes.filter((n) => n.column === 1 && !shownRows.includes(n.row)).length;
  const columns = new Set(map.nodes.map((n) => n.column)).size;

  const slot = (row: number) => {
    const i = shownRows.indexOf(row);
    return i >= 0 ? i : 0;
  };
  const nodes = map.nodes.filter((n) => n.column === 0 || shownRows.includes(n.row));
  const at = new Map(
    nodes.map((n) => [n.tag, { n, x: columns === 1 ? W / 2 : COL_X[n.column], y: TOP + slot(n.row) * ROW_H }] as const),
  );
  const rows = Math.max(shownRows.length, 1);
  const H = TOP + (rows - 1) * ROW_H + 58 + (more > 0 ? 22 : 0);
  const ink = animate;

  const edges = map.edges.flatMap((e) => {
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (!a || !b) return [];
    const [x1, y1] = port(a.n.kind, a.x, a.y, "out");
    const [x2, y2] = port(b.n.kind, b.x, b.y, "in");
    const mid = Math.round((x1 + x2) / 2);
    const d = `M${x1} ${y1} H${mid} V${y2} H${x2 - 5}`;
    const cls = `edge edge-${e.kind}${e.failing ? " edge-failing" : ""}`;
    return [
      <g key={`${e.from}>${e.to}`} className={cls}>
        <path d={d} pathLength={1} className={ink ? "ink" : undefined} fill="none" />
        {ink && e.failing ? <path d={d} pathLength={1} className="front" fill="none" /> : null}
        <path d={`M${x2 - 7} ${y2 - 4} L${x2} ${y2} L${x2 - 7} ${y2 + 4} Z`} className="arrow" />
      </g>,
    ];
  });

  const gov = governingTag ? at.get(governingTag) : undefined;

  return (
    <div className="path">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={map.line} className={animate ? "path-svg path-animate" : "path-svg"}>
        <title>{map.title}</title>
        {edges}
        {[...at.values()].map(({ n, x, y }) => (
          <g key={n.tag} data-tag={n.tag} className={`node node-${n.tone}${n.failing ? " node-failing" : ""}`}>
            <title>{[n.tag, n.word, ...n.lines].filter(Boolean).join(" · ")}</title>
            <Symbol kind={n.kind} x={x} y={y} ink={ink} />
            {n.tag === governingTag && n.failing ? <path d={cloudPath(n.kind, x, y)} className={ink ? "cloud cloud-in" : "cloud"} /> : null}
            <text x={x} y={y + boxOf(n.kind).h + 18} className="node-tag">
              {short(n.tag)}
            </text>
            {n.word ? (
              <text x={x} y={y + boxOf(n.kind).h + 30} className="node-word">
                {n.word}
              </text>
            ) : null}
          </g>
        ))}
        {gov && value ? (
          <g className={ink ? "callout callout-in" : "callout"}>
            <path d={`M${gov.x + 8} ${gov.y - boxOf(gov.n.kind).h - 4} L${gov.x + 18} ${gov.y - 34} H${gov.x + 24}`} fill="none" />
            <rect x={gov.x + 24} y={gov.y - 44} width={value.length * 7 + 12} height={18} rx={2} />
            <text x={gov.x + 30} y={gov.y - 31} className="callout-text">
              {value}
            </text>
          </g>
        ) : null}
        {more > 0 ? (
          <text x={COL_X[1]} y={H - 8} className="path-more">
            {`+${more} more`}
          </text>
        ) : null}
      </svg>
      {onNode
        ? [...at.values()].map(({ n, x, y }) => {
            const b = boxOf(n.kind);
            const w = Math.max(b.w * 2 + 12, 48);
            const h = Math.max(b.h * 2 + 12, 48);
            return (
              <button
                key={n.tag}
                type="button"
                className="path-node-btn"
                aria-label={`Inputs for ${n.tag}`}
                title={[n.tag, n.word, ...n.lines].filter(Boolean).join(" · ")}
                style={{ left: pct(x - w / 2, W), top: pct(y - h / 2, H), width: pct(w, W), height: pct(h, H) }}
                onClick={() => onNode(n.tag)}
              />
            );
          })
        : null}
    </div>
  );
}
