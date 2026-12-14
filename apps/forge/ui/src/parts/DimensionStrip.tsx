/**
 * The governing value against its limit, as a drawing dimension: a scale bar, witness lines at
 * the value and at the limit, and a dimension line between them carrying gauge()'s own words
 * ("over by 0.80 barg", "0.58 barg headroom"), written above the drawing as text that wraps. Every position and word comes from gauge(): the
 * scale runs 0 to the limit, or 0 to the value when it is over. Red and hatched only for a red
 * overshoot; an overshoot a relief valve carries is amber with no hatch.
 */
import { useId } from "react";
import { type GaugeCheck, gauge } from "../../../src/frontend/gauge";
import type { LimitLine } from "../types";
import "./verdict.css";

const W = 364;
const X0 = 10;
const SPAN = W - 2 * X0;
/** A label at the edge of the scale hangs inward, so a narrow panel never clips it. */
const anchor = (x: number) => (x > W - 70 ? "end" : x < 70 ? "start" : "middle");
const at = (share: number) => X0 + Math.min(Math.max(share, 0), 1) * SPAN;

export function DimensionStrip({ line, check, animate }: { line: LimitLine; check?: GaugeCheck; animate: boolean }) {
  const g = gauge(line, check);
  const hatchId = `hatch-${useId().replace(/:/g, "")}`;
  const tone = g.color === "danger" ? "danger" : line.carriedBy ? "carried" : g.color === "neutral" ? "unconfirmed" : "ink";
  const vx = at(g.fill);
  const lx = at(g.limitAt);
  const lo = Math.min(vx, lx);
  const hi = Math.max(vx, lx);
  const over = g.fill > g.limitAt;
  return (
    <figure className={`dim dim-${tone}${animate ? " dim-animate" : ""}`}>
      <figcaption className="dim-head">
        <span className="label dim-state">{g.state.text}</span>
        <span className="dim-title">{g.title}</span>
      </figcaption>
      <p className="dim-margin">{g.margin}</p>
      <svg viewBox={`0 0 ${W} 84`} role="img" aria-label={g.ariaLabel} className="dim-svg">
        <defs>
          <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" className="dim-hatch-ground" />
            <line x1="0" y1="0" x2="0" y2="6" className="dim-hatch-line" />
          </pattern>
        </defs>
        {/* dimension line between the witnesses, with arrowheads and gauge's margin text */}
        <line x1={lo} y1={16} x2={hi} y2={16} className="dim-line" />
        <path d={`M${lo + 6} 12 L${lo} 16 L${lo + 6} 20`} className="dim-arrow" />
        <path d={`M${hi - 6} 12 L${hi} 16 L${hi - 6} 20`} className="dim-arrow" />
        {/* scale bar */}
        <rect x={X0} y={34} width={SPAN} height={12} className="dim-track" />
        <rect x={X0} y={34} width={Math.min(vx, lx) - X0} height={12} className="dim-fill" />
        {over ? (
          <rect x={lx} y={34} width={vx - lx} height={12} className={g.color === "danger" ? "dim-over hatch" : "dim-over"}
            // A style, not the fill attribute: the stylesheet's amber .dim-over fill would beat an attribute.
            style={g.color === "danger" ? { fill: `url(#${hatchId})` } : undefined}
          />
        ) : null}
        {/* witness lines */}
        <line x1={vx} y1={10} x2={vx} y2={52} className="dim-witness dim-witness-value" />
        <line x1={lx} y1={10} x2={lx} y2={56} className="dim-witness dim-witness-limit" />
        <text x={vx} y={66} className="dim-value" textAnchor={anchor(vx)}>
          {`${line.value.toFixed(2)} ${line.unit}`}
        </text>
        <text x={lx} y={80} className="dim-limit" textAnchor={anchor(lx)}>
          {`limit ${line.limit.toFixed(2)} ${line.unit}`}
        </text>
      </svg>
    </figure>
  );
}
