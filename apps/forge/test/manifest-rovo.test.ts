import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// app.rovo is required from 5 Jan 2027 for apps with rovo:skill or rovo:mcp
// modules. Limits from the Forge manifest reference ("Rovo metadata") and the
// rovo:skill reference: the full skill name is `<tag>-<name>`, at most 64.
const manifest = parse(readFileSync(new URL("../manifest.yml", import.meta.url), "utf8")) as {
  app: { rovo?: { tag: string; description: string; keywords: string[] } };
  modules: { "rovo:skill": { key: string; source: { dir: string } }[] };
};

describe("app.rovo metadata", () => {
  it("is present, with a tag of 8 characters or fewer, a description of 100 or fewer and keywords totalling 50 or fewer", () => {
    const rovo = manifest.app.rovo!;
    expect(rovo).toBeDefined();
    expect(rovo.tag.length).toBeGreaterThan(0);
    expect(rovo.tag.length).toBeLessThanOrEqual(8);
    expect(rovo.description.length).toBeGreaterThan(0);
    expect(rovo.description.length).toBeLessThanOrEqual(100);
    expect(rovo.keywords.length).toBeGreaterThan(0);
    expect(rovo.keywords.join("").length).toBeLessThanOrEqual(50);
  });

  it("leaves every skill name 55 characters or fewer, matching its directory", () => {
    for (const skill of manifest.modules["rovo:skill"]) {
      const md = readFileSync(new URL(`../${skill.source.dir}/SKILL.md`, import.meta.url), "utf8");
      const name = /^---\n[\s\S]*?^name:\s*(\S+)\s*$/m.exec(md)?.[1];
      expect(name).toBeDefined();
      expect(name!.length).toBeLessThanOrEqual(55);
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(skill.source.dir.split("/").pop()).toBe(name);
      expect(`${manifest.app.rovo!.tag}-${name}`.length).toBeLessThanOrEqual(64);
    }
  });
});
