import { describe, expect, it } from "vitest";
import { clockNotice } from "../src/frontend/look.ts";

// Found by hand on MOC-17 (dev 8.15.0): the red box under the verdict led with the clock's raw
// arithmetic ("E-101: expiry 2026-12-01T23:59:59.999Z, evaluated at 2026-12-09T05:32:24.117Z →
// now ≥ expiry, 8 days overdue"), titled with a check code, and repeated the Next line's advice.
const line = "E-101: expiry 2026-12-01T23:59:59.999Z, evaluated at 2026-12-09T05:32:24.117Z → now ≥ expiry, 8 days overdue.";
const at = "2026-12-09T05:32:24.117Z";

describe("the daily clock's flag on the panel", () => {
  it("leads with a plain sentence: the approved end, how long overdue, when it was flagged", () => {
    const n = clockNotice({ at, line, stillOverdue: true }, "2026-12-01");
    expect(n.title).toBe("Past its approved end");
    expect(n.text).toBe("Approved until 2026-12-01, now 8 days overdue. The daily check flagged it on 2026-12-09 05:32 UTC.");
    expect(n.title + n.text).not.toMatch(/\bC4\b|T\d\d:\d\d/);
  });

  it("keeps the clock's own line as the record, after the plain sentence", () => {
    expect(clockNotice({ at, line, stillOverdue: true }, "2026-12-01").record).toBe(`Clock record: ${line}`);
  });

  it("does not repeat the Next line's advice", () => {
    const n = clockNotice({ at, line, stillOverdue: true }, "2026-12-01");
    expect(n.text).not.toMatch(/take the temporary change out|extend it/i);
  });

  it("says plainly when the flag is about to clear", () => {
    const n = clockNotice({ at, line, stillOverdue: false }, "2026-12-31");
    expect(n.title).toBe("Flagged overdue by the daily check");
    expect(n.text).toBe(
      "The daily check flagged it on 2026-12-09 05:32 UTC. It checks as within its approved period now (until 2026-12-31), so the next daily run clears the flag.",
    );
  });

  it("does without the end date or the day count when it has neither", () => {
    const n = clockNotice({ at, line: "E-101: overdue.", stillOverdue: true }, undefined);
    expect(n.text).toBe("Past the end it was approved for. The daily check flagged it on 2026-12-09 05:32 UTC.");
  });

  it("says 1 day, not 1 days", () => {
    const n = clockNotice({ at, line: "E-101: … now ≥ expiry, 1 day overdue.", stillOverdue: true }, "2026-12-08");
    expect(n.text).toMatch(/^Approved until 2026-12-08, now 1 day overdue\./);
  });
});
