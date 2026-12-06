/**
 * Layout rules for the Margin panel that a reader feels in the first seconds,
 * checked on the source (the view is UI Kit, rendered by Jira, not here).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../src/frontend/margin.tsx", import.meta.url), "utf8");
const verdict = src.slice(src.indexOf("const Verdict = ("), src.indexOf("const ReplayAnswer"));

describe("the verdict comes first", () => {
  // Found by hand on MOC-17: the C4 clock flag and the "edited after approval" notice sat
  // above the verdict, so the first thing an approver read was two red boxes of detail.
  it("draws the status and Next before the clock flag and the approval notice", () => {
    const status = verdict.indexOf("<StatusLozenge status={a.status} />");
    const next = verdict.indexOf("{data.next}");
    expect(status).toBeGreaterThan(-1);
    expect(next).toBeGreaterThan(status);
    expect(verdict.indexOf("{data.clock ?")).toBeGreaterThan(next);
    expect(verdict.indexOf("{data.notice ?")).toBeGreaterThan(next);
  });
});
