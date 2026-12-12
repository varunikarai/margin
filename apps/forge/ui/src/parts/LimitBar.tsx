import { type GaugeCheck, gauge } from "../../../src/frontend/gauge";
import type { LimitLine } from "../types";
import "./parts.css";

const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

/**
 * One limit as an ISA-style analog bar: the fill, a tick at the limit and, only for a red
 * overshoot, a hatched band past the tick. Every number and word comes from gauge().
 */
export function LimitBar({ line, check }: { line: LimitLine; check?: GaugeCheck }) {
  const g = gauge(line, check);
  const tone = g.color === "danger" ? "danger" : line.carriedBy ? "carried" : g.color === "neutral" ? "unconfirmed" : "ink";
  return (
    <div className={`limitbar limitbar-${tone}`}>
      <div className="limitbar-head">
        <span className="limitbar-state label">{g.state.text}</span>
        <span className="limitbar-title">{g.title}</span>
      </div>
      <div className="limitbar-track" role="img" aria-label={g.ariaLabel}>
        <div className="limitbar-fill" style={{ width: pct(Math.min(g.fill, g.limitAt)) }} />
        {g.color === "danger" ? (
          <div className="limitbar-over hatch" style={{ left: pct(g.limitAt), width: pct(Math.max(g.fill - g.limitAt, 0)) }} />
        ) : g.fill > g.limitAt ? (
          <div className="limitbar-over" style={{ left: pct(g.limitAt), width: pct(g.fill - g.limitAt) }} />
        ) : null}
        <div className="limitbar-tick" style={{ left: pct(g.limitAt) }} />
      </div>
      <div className="limitbar-read num">
        <span>{g.reading}</span>
        <span className="limitbar-sep"> · </span>
        <span className="limitbar-margin">{g.margin}</span>
      </div>
    </div>
  );
}
