import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  class JiraError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  /** Jira's app properties: JSON text per key, 32 KB at most, handed back as text. */
  const props = new Map<string, string>();
  return { JiraError, props, puts: [] as string[] };
});

vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));
vi.mock("../backend/jira.ts", () => ({
  JiraError: h.JiraError,
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown } = {}) => {
    const base = "/rest/forge/1/app/properties";
    if (path.value === base) return { status: 200, body: { keys: [...h.props.keys()].map((key) => ({ key })) } };
    const key = path.value.slice(base.length + 1);
    if (init.method === "PUT") {
      const text = JSON.stringify(init.body);
      if (Buffer.byteLength(text) > 32 * 1024) throw new h.JiraError("HTTP 403: The value cannot be bigger than 32 KB.", 403);
      h.props.set(key, text);
      h.puts.push(key);
      return { status: 200, body: {} };
    }
    const text = h.props.get(key);
    if (text === undefined) throw new h.JiraError("HTTP 404", 404);
    return { status: 200, body: { key, value: text } };
  }),
}));

import { MAX_VALUE_BYTES, getJson, hasKey, listKeys, putJson } from "../backend/appStore.ts";

/** Hard to compress, so it really needs several parts. */
function noise(bytes: number): string {
  let s = "";
  let x = 7;
  while (s.length < bytes) {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    s += x.toString(36);
  }
  return s.slice(0, bytes);
}

beforeEach(() => {
  h.props.clear();
  h.puts.length = 0;
});

describe("app property store", () => {
  it("stores a small value in one property and reads it back", async () => {
    await putJson("margin.package.MOC-1", { url: "https://x", n: 1 });
    expect(h.puts).toEqual(["margin.package.MOC-1"]);
    expect(await getJson("margin.package.MOC-1")).toEqual({ url: "https://x", n: 1 });
    expect(await hasKey("margin.package.MOC-1")).toBe(true);
  });

  it("reads a missing key as undefined", async () => {
    expect(await getJson("margin.package.MOC-404")).toBeUndefined();
    expect(await hasKey("margin.package.MOC-404")).toBe(false);
  });

  it("splits a value over Jira's 32 KB limit into parts and writes the head last", async () => {
    const big = { s: noise(100_000) };
    await putJson("margin.plant.abc", big);
    expect(h.puts.length).toBeGreaterThan(2);
    expect(h.puts.at(-1)).toBe("margin.plant.abc");
    for (const k of h.puts) expect(Buffer.byteLength(h.props.get(k) ?? "")).toBeLessThanOrEqual(32 * 1024);
    expect(await getJson("margin.plant.abc")).toEqual(big);
  });

  it("refuses to read a value whose parts were cut off", async () => {
    await putJson("margin.plant.abc", { s: noise(100_000) });
    h.props.delete("margin.plant.abc~1");
    await expect(getJson("margin.plant.abc")).rejects.toThrow(/part 1 of \d+ is missing/);
  });

  it("refuses to read a value whose parts were changed", async () => {
    await putJson("margin.plant.abc", { s: noise(100_000) });
    await putJson("margin.plant.other", { s: noise(100_000).split("").reverse().join("") });
    h.props.set("margin.plant.abc~0", h.props.get("margin.plant.other~0") ?? "");
    await expect(getJson("margin.plant.abc")).rejects.toThrow();
  });

  it("reads a head that was never finished as missing", async () => {
    h.props.set("margin.plant.abc~0", JSON.stringify({ z: "AAAA" }));
    expect(await getJson("margin.plant.abc")).toBeUndefined();
  });

  it("lists head keys by prefix and leaves the parts out", async () => {
    await putJson("margin.run.MOC-1.1.a", { x: 1 });
    await putJson("margin.run.MOC-14.1.b", { x: 2 });
    await putJson("margin.run.MOC-1.2.c", { s: noise(MAX_VALUE_BYTES * 3) });
    expect((await listKeys("margin.run.MOC-1.")).sort()).toEqual(["margin.run.MOC-1.1.a", "margin.run.MOC-1.2.c"]);
  });

  it("refuses a key that contains the part separator", async () => {
    await expect(putJson("margin.run~x", 1)).rejects.toThrow(/must not contain/);
  });
});
