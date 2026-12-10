/**
 * Layout rules for the Plant explorer page, checked on the source (the view is UI Kit,
 * rendered by Jira, not here). Found by hand on dev 8.15.0, 2026-12-09 (design pass item 14).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../src/frontend/explorer.tsx", import.meta.url), "utf8");
const page = src.slice(src.indexOf("const Explorer = ()"));

describe("the page title is printed once", () => {
  // Jira prints "Margin plant explorer" above the page; the page printed "Plant explorer: MOC" under it.
  it("draws no large heading of its own, in the page, the loading state or the failure", () => {
    expect(src).not.toMatch(/<Heading size="large"/);
    expect(src).not.toMatch(/Plant explorer:/);
  });

  it("keeps the project name in the intro line", () => {
    expect(page).toContain("`Every work item in ${page.project}.");
  });
});

describe("changes come before items with no change", () => {
  it("draws the change table first and the no-change items under their own heading", () => {
    const changeTable = page.indexOf("rows={changed.map(");
    const bareHeading = page.indexOf("No change recorded (${bare.length})");
    const bareTable = page.indexOf("rows={bare.map(");
    expect(changeTable).toBeGreaterThan(-1);
    expect(bareHeading).toBeGreaterThan(changeTable);
    expect(bareTable).toBeGreaterThan(bareHeading);
  });
});

describe("the approval column agrees with the Jira status", () => {
  // MOC-14 showed a green "Approved 2026-12-05 19:20 UTC" beside Jira status Draft.
  it("greys the lozenge and says where the item went when it was moved back", () => {
    const col = src.slice(src.indexOf('key: "approval",\n      content'), src.indexOf('{ key: "status", content: <Text>'));
    expect(col).toMatch(/appearance=\{r\.movedBack \? "default"/);
    expect(col).toContain("since moved back to ${r.status}");
  });
});

describe("the clock flag reads like the panel's", () => {
  it("says 'The daily check flagged it on', with no check code", () => {
    expect(src).toContain("The daily check flagged it on ${utc(r.flagged.at)}.");
    expect(src).not.toMatch(/Flagged by the daily C4 clock/);
  });
});
