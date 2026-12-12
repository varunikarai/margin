/**
 * B7, together with approved changes: the backend returns one joint limit line and its
 * arithmetic. Shown as the joint value against the limit, the work items in force as chips,
 * and the joint arithmetic. Nothing is split per change on screen.
 */
import type { GaugeCheck } from "../../../src/frontend/gauge";
import type { LimitLine } from "../types";
import { DimensionStrip } from "./DimensionStrip";
import { Workings } from "./Workings";
import "./verdict.css";

export function StackUp({
  line,
  check,
  keys,
  arithmetic,
  animate,
}: {
  line: LimitLine;
  check?: GaugeCheck;
  keys: string[];
  arithmetic: string[];
  animate: boolean;
}) {
  return (
    <div className="stackup">
      <div className="stackup-keys">
        <span className="label">In force with this change</span>
        <ul className="chips">
          {keys.map((k) => (
            <li key={k} className="chip num">
              {k}
            </li>
          ))}
        </ul>
      </div>
      <DimensionStrip line={line} check={check} animate={animate} />
      <Workings lines={arithmetic} refused={line.exceeded && !line.carriedBy} animate={animate} />
    </div>
  );
}
