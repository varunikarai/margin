/**
 * The gauge for one "value against a limit" line in the panel. Pure, no Forge
 * imports, so it is unit tested and the panel only lays it out.
 *
 * It shows what the engine decided and nothing more: `exceeded` comes from the
 * engine's own comparison, never from rounding the numbers shown here. There is
 * no "close to the limit" band, because the basis does not define one.
 */

export interface GaugeLimit {
  checkId: string;
  name: string;
  value: number;
  limit: number;
  unit: string;
  exceeded: boolean;
}

export interface Gauge {
  /** e.g. "C2 · E-101 design pressure" */
  title: string;
  /** Bar fill, 0 to 1: the share of the limit used, full when exceeded. */
  fill: number;
  /** UI Kit ProgressBar appearance. It has no red, so an exceeded limit also carries the lozenge. */
  appearance: "success" | "default";
  /** Lozenge text and appearance. */
  state: { text: string; appearance: "success" | "removed" };
  /** e.g. "10.80 barg of 10.00 barg (108.0% of limit)" */
  reading: string;
  /** e.g. "over by 0.80 barg", "at the limit" or "6.40 barg headroom" */
  margin: string;
  /** Screen-reader label for the bar. */
  ariaLabel: string;
}

const f2 = (x: number) => x.toFixed(2);

export function gauge(l: GaugeLimit): Gauge {
  const ratio = l.limit > 0 ? l.value / l.limit : l.value > 0 ? Infinity : 0;
  const pct = Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}% of limit` : "limit is zero";
  const fill = l.exceeded ? 1 : Math.min(Math.max(Number.isFinite(ratio) ? ratio : 1, 0), 1);
  const reading = `${f2(l.value)} ${l.unit} of ${f2(l.limit)} ${l.unit} (${pct})`;
  // The engine counts a value within one part in 10^9 of the limit as at it.
  const over = l.value - l.limit;
  const margin = l.exceeded
    ? f2(Math.max(over, 0)) === "0.00"
      ? "at the limit"
      : `over by ${f2(over)} ${l.unit}`
    : `${f2(Math.max(l.limit - l.value, 0))} ${l.unit} headroom`;
  return {
    title: `${l.checkId} · ${l.name}`,
    fill,
    appearance: l.exceeded ? "default" : "success",
    state: l.exceeded ? { text: "EXCEEDED", appearance: "removed" } : { text: "WITHIN", appearance: "success" },
    reading,
    margin,
    ariaLabel: `${l.name}: ${reading}, ${margin}`,
  };
}
