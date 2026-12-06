import { describe, expect, it } from "vitest";
import { stopwatch } from "../backend/timing.ts";

describe("stopwatch", () => {
  it("notes each step's own duration, also when steps overlap, and the total", async () => {
    let t = 0;
    const sw = stopwatch(() => t);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = sw.time("a", async () => {
      await gate;
      return "A";
    });
    t = 40;
    const b = sw.time("b", Promise.resolve("B"));
    expect(await b).toBe("B");
    t = 100;
    release();
    expect(await a).toBe("A");
    expect(sw.line()).toBe("100 ms (b 0, a 100)");
  });

  it("still notes a step that throws, and rethrows", async () => {
    const sw = stopwatch(() => 0);
    await expect(sw.time("bad", Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(sw.line()).toBe("0 ms (bad 0)");
  });
});
