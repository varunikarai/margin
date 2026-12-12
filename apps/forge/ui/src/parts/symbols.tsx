/**
 * P&ID symbols for the path drawing, centred on (x, y), in the viewBox units of PathDrawing.
 * Every stroke carries pathLength=1 so the "inks in" animation can run a 0→1 dash offset
 * on any shape. The geometry follows plantMapSvg.ts, scaled to the 364-wide sheet.
 */
import type { ReactNode } from "react";

/** Half-width and half-height of each symbol's box: the cloud is fitted to it, ports sit on it. */
export const BOX: Record<string, { w: number; h: number }> = {
  pump: { w: 22, h: 22 },
  exchanger: { w: 24, h: 18 },
  vessel: { w: 13, h: 22 },
  psv: { w: 14, h: 20 },
  line: { w: 40, h: 9 },
};
export const boxOf = (kind: string) => BOX[kind] ?? { w: 18, h: 18 };

/** Where an edge leaves (out) or joins (in) a symbol. */
export function port(kind: string, x: number, y: number, side: "out" | "in"): [number, number] {
  const b = boxOf(kind);
  if (side === "out") return kind === "pump" ? [x + 24, y - 12] : [x + b.w, y];
  return [x - b.w, y];
}

export function Symbol({ kind, x, y, ink }: { kind: string; x: number; y: number; ink: boolean }) {
  const c = ink ? "ink" : undefined;
  const shapes: ReactNode[] = [];
  switch (kind) {
    case "pump":
      shapes.push(<circle key="c" cx={x} cy={y} r={16} pathLength={1} className={c} />);
      shapes.push(<path key="d" d={`M${x} ${y - 16} H${x + 24} V${y - 8} H${x + 13}`} pathLength={1} className={c} fill="none" />);
      shapes.push(<path key="b" d={`M${x - 13} ${y + 21} H${x + 13} L${x + 8} ${y + 13} H${x - 8} Z`} pathLength={1} className={c} />);
      break;
    case "exchanger":
      shapes.push(<circle key="c" cx={x} cy={y} r={17} pathLength={1} className={c} />);
      shapes.push(
        <path key="z" d={`M${x - 24} ${y + 5} H${x - 9} L${x - 4} ${y - 7} L${x + 2} ${y + 7} L${x + 8} ${y - 5} H${x + 24}`} pathLength={1} className={c} fill="none" />,
      );
      break;
    case "vessel":
      shapes.push(<rect key="v" x={x - 13} y={y - 22} width={26} height={44} rx={13} pathLength={1} className={c} />);
      break;
    case "psv":
      shapes.push(<path key="a" d={`M${x - 14} ${y - 8} V${y + 8} L${x} ${y} Z`} pathLength={1} className={c} />);
      shapes.push(<path key="b" d={`M${x - 8} ${y + 14} H${x + 8} L${x} ${y} Z`} pathLength={1} className={c} />);
      shapes.push(
        <path key="s" d={`M${x} ${y} V${y - 5} L${x - 5} ${y - 8} L${x + 5} ${y - 11} L${x - 5} ${y - 14} L${x + 5} ${y - 17} L${x} ${y - 20}`} pathLength={1} className={c} fill="none" />,
      );
      break;
    case "line":
      shapes.push(<path key="p" d={`M${x - 40} ${y} H${x + 40}`} pathLength={1} className={c} fill="none" strokeWidth={4} />);
      for (const vx of [x - 40, x + 40]) {
        shapes.push(<path key={`v${vx}`} d={`M${vx - 7} ${y - 6} V${y + 6} L${vx + 7} ${y - 6} V${y + 6} Z`} pathLength={1} className={c} />);
      }
      break;
    default:
      shapes.push(<rect key="u" x={x - 16} y={y - 16} width={32} height={32} rx={3} strokeDasharray="4 3" />);
  }
  return <g className="symbol">{shapes}</g>;
}

/**
 * A revision cloud: 14 outward arcs around an ellipse fitted to the symbol's box, the
 * drafting mark for "this is what changed / what fails".
 */
export function cloudPath(kind: string, x: number, y: number): string {
  const b = boxOf(kind);
  const rx = b.w + 12;
  const ry = b.h + 14;
  const n = 14;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([x + rx * Math.cos(t), y + ry * Math.sin(t)]);
  }
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 1; i <= n; i++) {
    const [px, py] = pts[i % n]!;
    const [qx, qy] = pts[i - 1]!;
    const r = Math.hypot(px - qx, py - qy) * 0.62;
    d += ` A${f(r)} ${f(r)} 0 0 1 ${f(px)} ${f(py)}`;
  }
  return `${d} Z`;
}
