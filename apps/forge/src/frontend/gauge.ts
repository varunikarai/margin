/**
 * The gauge for one "value against a limit" line in the panel. Pure, no Forge
 * imports, so it is unit tested and the panel only lays it out.
 *
 * It shows what the engine decided and nothing more: `exceeded` comes from the
 * engine's own comparison, never from rounding the numbers shown here, and
 * "not confirmed" comes from the deciding check's own status. The gauge never
 * applies a band of its own.
 */

/** Plain names for the checks, the same as backend/core/explain.ts (a test keeps them equal). */
export const CHECK_NAMES: Record<string, string> = {
  C1: "Replacement in kind",
  C2: "Pump shutoff pressure",
  C3: "Setpoint ordering",
  C4: "Temporary-change clock",
  C5: "Relief basis",
  C6: "Trapped-liquid thermal expansion",
  B7: "Together with approved changes",
  INPUT: "Input",
  UNITS: "Units against the record",
};

export interface GaugeLimit {
  checkId: string;
  name: string;
  value: number;
  limit: number;
  unit: string;
  exceeded: boolean;
  /** Over the limit, but this relief valve is set and sized for it: amber, not red. */
  carriedBy?: string;
}

/** What the check that drew this line said: its status and whether it rests on an estimate. */
export interface GaugeCheck {
  status: "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA";
  estimate: boolean;
}

export interface Gauge {
  /** e.g. "Pump shutoff pressure vs E-101 design pressure (C2)" */
  title: string;
  /**
   * Bar fill, 0 to 1 of the track. The track runs to the limit when the value is within it
   * (fill = share of the limit used) and to the value when it is over (fill = 1).
   */
  fill: number;
  /** Where the limit tick sits on the track, 0 to 1: at the end when within, short of the end when over. */
  limitAt: number;
  /** Bar colour: red when over, grey when the engine could not confirm the estimate or relief carries it, green when within. */
  color: "danger" | "neutral" | "success";
  /** Lozenge text and appearance. */
  state: { text: string; appearance: "success" | "removed" | "moved" };
  /** e.g. "10.80 barg of 10.00 barg (108.0% of limit)" */
  reading: string;
  /** e.g. "over by 0.80 barg", "at the limit", "6.40 barg headroom" or "0.24 barg headroom on an estimate" */
  margin: string;
  /** Screen-reader label for the bar. */
  ariaLabel: string;
}

const f2 = (x: number) => x.toFixed(2);

/**
 * The gauge for one limit line. With the deciding check's status and estimate
 * flag (the panel passes them), an estimate the engine could not confirm
 * (NEEDS_DATA) is never drawn as a green "within": it reads NOT CONFIRMED.
 */
export function gauge(l: GaugeLimit, check?: GaugeCheck): Gauge {
  const ratio = l.limit > 0 ? l.value / l.limit : l.value > 0 ? Infinity : 0;
  const pct = Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}% of limit` : "limit is zero";
  const fill = l.exceeded ? 1 : Math.min(Math.max(Number.isFinite(ratio) ? ratio : 1, 0), 1);
  // Over the limit the track is scaled to the value, so the part past the tick is the excess.
  const limitAt = l.exceeded ? (l.value > 0 && l.limit > 0 ? Math.min(l.limit / l.value, 1) : 0) : 1;
  const reading = `${f2(l.value)} ${l.unit} of ${f2(l.limit)} ${l.unit} (${pct})`;
  const estimate = check?.estimate === true;
  const unconfirmed = !l.exceeded && estimate && check?.status === "NEEDS_DATA";
  // The engine counts a value within one part in 10^9 of the limit as at it.
  const over = l.value - l.limit;
  const margin =
    (l.exceeded
      ? f2(Math.max(over, 0)) === "0.00"
        ? "at the limit"
        : `over by ${f2(over)} ${l.unit}`
      : `${f2(Math.max(l.limit - l.value, 0))} ${l.unit} headroom`) +
    (estimate ? " on an estimate" : "") +
    (l.carriedBy ? `, ${l.carriedBy} sized to relieve it` : "");
  const state: Gauge["state"] = l.exceeded
    ? l.carriedBy
      ? { text: "RELIEF CARRIES IT", appearance: "moved" }
      : { text: "EXCEEDED", appearance: "removed" }
    : unconfirmed
      ? { text: "NOT CONFIRMED", appearance: "moved" }
      : { text: estimate ? "WITHIN · ESTIMATE" : "WITHIN", appearance: "success" };
  const name = CHECK_NAMES[l.checkId];
  return {
    title: name ? `${name} vs ${l.name} (${l.checkId})` : `${l.checkId} · ${l.name}`,
    fill,
    limitAt,
    color: l.carriedBy ? "neutral" : l.exceeded ? "danger" : unconfirmed ? "neutral" : "success",
    state,
    reading,
    margin,
    ariaLabel: `${l.name}: ${reading}, ${margin}${unconfirmed ? ", not confirmed" : ""}`,
  };
}
