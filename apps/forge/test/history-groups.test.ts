import { describe, expect, it } from "vitest";
import { groupBy, groupRuns, groupSpan, groupSurfaces } from "../src/frontend/historyGroups.ts";

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: `r${n}`,
  at: `2026-12-05T${String(10 + n).padStart(2, "0")}:52:00.000Z`,
  surface: "check_change",
  accountId: "u1",
  status: "BLOCK",
  allowed: false,
  headline: "P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg",
  changeHash: "9849355b7aaa",
  plantHash: "8ac691b276fd",
  engineVersion: "0.4.0",
  formulas: "C1-1.0.0, C2-1.1.0",
  ...over,
});

describe("grouping runs of identical verdicts", () => {
  // Found by hand on MOC-13: 16 identical BLOCK rows read as noise to an approver.
  it("folds consecutive identical verdicts into one group and keeps every row", () => {
    const rows = [row(9), row(8, { surface: "moc-package", accountId: "u2" }), row(7, { surface: "validator" }), row(1)];
    const groups = groupRuns(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows.map((r) => r.id)).toEqual(["r9", "r8", "r7", "r1"]);
  });

  it("starts a new group when anything the engine used or said differs", () => {
    for (const over of [
      { status: "NEEDS_MOC" },
      { allowed: true },
      { headline: "other" },
      { changeHash: "aaaaaaaaaaaa" },
      { plantHash: "bbbbbbbbbbbb" },
      { engineVersion: "0.5.0" },
      { formulas: "C1-1.0.0, C2-1.2.0" },
    ]) {
      expect(groupRuns([row(3), row(2, over), row(1)]).map((g) => g.rows.length), JSON.stringify(over)).toEqual([1, 1, 1]);
    }
  });

  it("never joins equal verdicts that are not next to each other", () => {
    const groups = groupRuns([row(3), row(2, { status: "PASS", allowed: true }), row(1)]);
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([["r3"], ["r2"], ["r1"]]);
  });

  it("loses no row and changes no order over a long history", () => {
    const rows = Array.from({ length: 16 }, (_, i) => row(16 - i, i % 5 === 4 ? { plantHash: `p${i}` } : {}));
    expect(groupRuns(rows).flatMap((g) => g.rows)).toEqual(rows);
  });
});

describe("what a group says", () => {
  const g = { rows: [row(9, { accountId: "u2" }), row(5), row(0, { accountId: undefined })] };

  it("gives the time span, oldest to newest", () => {
    expect(groupSpan(g)).toBe("2026-12-05 10:52–19:52 UTC");
    expect(groupSpan({ rows: [row(1, { at: "2026-12-06T01:00:00.000Z" }), row(0, { at: "2026-12-05T23:00:00.000Z" })] })).toBe(
      "2026-12-05 23:00 UTC – 2026-12-06 01:00 UTC",
    );
    expect(groupSpan({ rows: [row(1)] })).toBe("2026-12-05 11:52 UTC");
  });

  it("counts people, and the app when a run had no user", () => {
    expect(groupBy(g)).toBe("by 2 people and the app");
    expect(groupBy({ rows: [row(1), row(0)] })).toBe("by 1 person");
    expect(groupBy({ rows: [row(1, { accountId: undefined })] })).toBe("by the app");
  });

  it("lists where the runs came from, most first", () => {
    const rows = [row(3, { surface: "validator" }), row(2), row(1), row(0, { surface: "moc-package" })];
    expect(groupSurfaces({ rows }, (r) => r.surface)).toEqual([
      ["check_change", 2],
      ["validator", 1],
      ["moc-package", 1],
    ]);
  });
});

describe("the span of a run, to the minute", () => {
  // Found by hand on MOC-14 (dev 8.15.0): two runs seconds apart read "2026-12-04 19:50–19:50 UTC".
  it("prints one time when the runs fall in the same minute", () => {
    const g = { rows: [{ at: "2026-12-04T19:50:41.000Z" }, { at: "2026-12-04T19:50:02.000Z" }] } as never;
    expect(groupSpan(g)).toBe("2026-12-04 19:50 UTC");
  });
});
