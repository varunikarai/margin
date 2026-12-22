/** Input a visitor can type or put in a link, and the words the page answers with. */
import { describe, expect, it } from "vitest";
import { assessRaw } from "../../forge/backend/core/assess.ts";
import { LINES, PLANT, changeOf, fromHash, run } from "../src/model.ts";
import { plainWords } from "../src/plain.ts";

const words = (hash: string) => {
  const a = run(fromHash(hash));
  return { a, text: plainWords(a, PLANT) };
};

describe("numbers that cannot be right", () => {
  it("does not blame missing data for an impeller past the casing maximum", () => {
    const { a, text } = words("#pump=P-101&impellerDiameter=300");
    expect(a.allowed).toBe(false);
    expect(a.checks.some((c) => c.checkId === "INPUT")).toBe(true);
    expect(text).toContain("missing or impossible");
  });

  it("answers a number far past any plant value instead of crashing", () => {
    for (const v of ["1e200", "-1e200", "1e9"]) {
      const { a } = words(`#pump=P-101&speed=${v}`);
      expect(a.allowed, v).toBe(false);
    }
  });

  it("answers every line and temperature exactly as the Jira gate does", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    for (const tag of LINES) {
      for (const t of [-5, 10, 24.5, 25, 25.5, 60]) {
        const s = fromHash(`#line=${tag}&maxTemperature=${t}&canBeBlockedIn=1`);
        expect(run(s, now), `${tag} at ${t}`).toEqual(assessRaw("This change", changeOf(s), PLANT, now));
      }
    }
    expect(run(fromHash("#line=L-101&maxTemperature=10&canBeBlockedIn=1")).allowed).toBe(false);
  });
});

describe("the plain sentence with another change in force", () => {
  it("says when the pressure it gives is this change's own", () => {
    const { a, text } = words("#pump=P-101&impellerDiameter=240&approved=change-8");
    expect(a.together?.length).toBeGreaterThan(0);
    expect(text).toMatch(/^On its own, /);
  });

  it("still leads with both changes when the joint limit decides", () => {
    expect(words("#demo=change-8&approved=change-4").text).toMatch(/^With both changes in place, .*10\.24/);
  });
});
