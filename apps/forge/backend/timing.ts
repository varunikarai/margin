/**
 * Wall-clock timing for one resolver call, logged as one line so a slow panel
 * can be read straight from `forge logs`. Each step keeps its own duration,
 * also when steps run at the same time.
 */

export interface Stopwatch {
  /** Await `p` (or call `f`) and note how long it took under `label`. */
  time<T>(label: string, p: Promise<T> | (() => Promise<T>)): Promise<T>;
  /** "2140 ms (change 310, history 1780, ...)": total since start, then each step in the order it finished. */
  line(): string;
}

export function stopwatch(now: () => number = Date.now): Stopwatch {
  const start = now();
  const steps: string[] = [];
  return {
    async time(label, p) {
      const s = now();
      try {
        return await (typeof p === "function" ? p() : p);
      } finally {
        steps.push(`${label} ${now() - s}`);
      }
    },
    line: () => `${now() - start} ms (${steps.join(", ")})`,
  };
}
