import { describe, expect, it } from "vitest";
import {
  type Change,
  type Check,
  type EngineConfig,
  type Equipment,
  DEFAULT_CONFIG,
  EngineInputError,
  evaluate,
} from "../src/index.ts";

const plant: Equipment[] = [{ tag: "V-1", kind: "vessel", design: {} }];
const change: Change = { id: "T", assetTag: "V-1", type: "permanent", oldSpec: {}, newSpec: {} };

/** A check that records the config it was given. */
function spy(seen: EngineConfig[]): Check {
  return {
    id: "SPY",
    version: "SPY-0",
    title: "records its config",
    appliesTo: () => true,
    run: (_c, _p, config) => {
      seen.push(config);
      return {
        checkId: "SPY",
        status: "PASS",
        inputs: {},
        outputs: {},
        formula: "",
        formulaVersion: "SPY-0",
        arithmetic: ["recorded"],
        estimate: false,
        citations: [],
        notes: [],
      };
    },
  };
}

describe("evaluate() and the clock", () => {
  it("passes its now to every check through the config", () => {
    const seen: EngineConfig[] = [];
    const at = new Date("2026-12-10T23:59:59.999Z");
    const v = evaluate(change, plant, DEFAULT_CONFIG, [spy(seen), spy(seen)], at);
    expect(seen.map((c) => c.now)).toEqual([at.toISOString(), at.toISOString()]);
    expect(v.computedAt).toBe(at.toISOString());
  });

  it("uses config.now as the clock when no now is passed", () => {
    const seen: EngineConfig[] = [];
    const v = evaluate(change, plant, { ...DEFAULT_CONFIG, now: "2026-12-01T00:00:00Z" }, [spy(seen)]);
    expect(seen[0]!.now).toBe("2026-12-01T00:00:00.000Z");
    expect(v.computedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("an explicit now wins over config.now", () => {
    const seen: EngineConfig[] = [];
    evaluate(change, plant, { ...DEFAULT_CONFIG, now: "2026-12-01T00:00:00Z" }, [spy(seen)], new Date("2026-12-02T00:00:00Z"));
    expect(seen[0]!.now).toBe("2026-12-02T00:00:00.000Z");
  });

  it("rejects a now that is not a valid time", () => {
    expect(() => evaluate(change, plant, { ...DEFAULT_CONFIG, now: "next Tuesday" }, [spy([])])).toThrow(EngineInputError);
  });

  it("does not change the caller's config", () => {
    const config = { ...DEFAULT_CONFIG };
    evaluate(change, plant, config, [spy([])], new Date("2026-12-01T00:00:00Z"));
    expect(config.now).toBeUndefined();
  });
});
