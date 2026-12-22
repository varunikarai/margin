import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error build.mjs is plain JavaScript with no type declarations.
import { build } from "../build.mjs";

let dir: string;
let html: string;
let bytes: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "margin-playground-"));
  const out = await build(dir);
  html = await readFile(out.file, "utf8");
  bytes = out.bytes;
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the built page", () => {
  it("is one self-contained file: no external script, style or image", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/<img[^>]+src=/i);
    expect(html).not.toContain("/*__CSS__*/");
    expect(html).not.toContain("//__JS__");
  });

  it("makes no network calls, and links only to this repository and the public reports the cases cite", () => {
    for (const api of ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "import("]) expect(html).not.toContain(api);
    const links = /<a href="https:\/\/github\.com\/varunikarai\/margin[^"]*">/g;
    expect(html.match(links)).toHaveLength(4);
    const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8"));
    const cited = new Set<string>([
      ...read("benchmark/cases.json").cases.flatMap((c: { source?: { url: string } }) => (c.source ? [c.source.url] : [])),
      ...Object.values(read("replay/real-cases.json").sources as Record<string, { url: string }>).map((s) => s.url),
    ]);
    const others = html.replace(links, "").match(/https?:\/\/[^\s"'`<>\\)]+/g) ?? [];
    expect(others.filter((u) => !cited.has(u))).toEqual([]);
    expect(html).toContain("default-src 'none'");
  });

  it("carries the engine, the demo plant and the note", () => {
    expect(html).toContain("This runs the same engine the Jira app runs; in Jira the same verdict refuses the Approve transition.");
    expect(html).toContain("OISD-GDN-178"); // an engine citation
    expect(html).toContain("impellerDiameterMaxForCasing"); // a demo plant field
  });

  it("stays small", () => {
    expect(bytes).toBeLessThan(250 * 1024);
  });
});
