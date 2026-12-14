/**
 * Every text colour is legible on the sheet and the surface, in light and dark: WCAG 2.1
 * contrast of at least 4.5:1 for body text. Read from tokens.css itself.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../ui/src/tokens.css", import.meta.url), "utf8");
const block = (selector: string) => css.slice(css.indexOf(selector), css.indexOf("}", css.indexOf(selector)));
const vars = (text: string) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!]));
const light = vars(block(":root"));
const dark = { ...light, ...vars(block('[data-color-mode="dark"]')) };

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

const TEXT = ["ink", "muted", "dim", "red", "teal", "amber-ink"];
const GROUNDS = ["sheet", "surface"];

describe.each([
  ["light", light],
  ["dark", dark],
])("%s tokens", (_, t) => {
  it.each(TEXT.flatMap((fg) => GROUNDS.map((bg) => [fg, bg])))("--%s on --%s reads at 4.5:1 or better", (fg, bg) => {
    expect(t[fg], fg).toBeDefined();
    expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it("red text on the red wash reads at 4.5:1 or better", () => {
    expect(contrast(t["red"]!, t["red-wash"]!)).toBeGreaterThanOrEqual(4.5);
  });
});

it("dark mode tells the browser, so native dropdowns and date pickers are dark too", () => {
  expect(block('[data-color-mode="dark"]')).toMatch(/color-scheme:\s*dark/);
});
