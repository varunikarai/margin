import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Equipment } from "@margin/engine";

const h = vi.hoisted(() => {
  class JiraError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  class RegisterUnavailableError extends Error {}
  return {
    JiraError,
    RegisterUnavailableError,
    /** Jira's app properties, as JSON text per key. */
    props: new Map<string, string>(),
    puts: [] as { key: string; as?: string }[],
    failPut: undefined as string | undefined,
    failList: undefined as string | undefined,
    defs: {} as Record<string, (req: { payload?: unknown; context?: unknown }) => Promise<unknown>>,
    /** The SQL register: what getPlant returns, or the error it throws. */
    register: [] as Equipment[],
    readError: undefined as string | undefined,
    replaceError: undefined as Error | undefined,
  };
});

vi.mock("@forge/api", () => ({
  route: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    value: strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ""), ""),
  }),
}));
vi.mock("@forge/resolver", () => ({
  default: class {
    define(name: string, fn: (req: { payload?: unknown; context?: unknown }) => Promise<unknown>) {
      h.defs[name] = fn;
    }
    getDefinitions() {
      return {};
    }
  },
}));
vi.mock("../backend/jira.ts", () => ({
  JiraError: h.JiraError,
  jiraJson: vi.fn(async (path: { value: string }, init: { method?: string; body?: unknown; as?: string } = {}) => {
    if (path.value.startsWith("/rest/api/3/mypermissions")) {
      return { status: 200, body: { permissions: { ADMINISTER: { havePermission: true } } } };
    }
    const base = "/rest/forge/1/app/properties";
    if (path.value === base) {
      if (h.failList) throw new h.JiraError(h.failList, 500);
      return { status: 200, body: { keys: [...h.props.keys()].map((key) => ({ key })) } };
    }
    const key = path.value.slice(base.length + 1);
    if (init.method === "PUT") {
      if (h.failPut) throw new h.JiraError(h.failPut, 500);
      h.props.set(key, JSON.stringify(init.body));
      h.puts.push({ key, as: init.as });
      return { status: 200, body: {} };
    }
    const text = h.props.get(key);
    if (text === undefined) throw new h.JiraError("HTTP 404", 404);
    return { status: 200, body: { key, value: text } };
  }),
}));
vi.mock("../backend/plantSource.ts", () => ({
  RegisterUnavailableError: h.RegisterUnavailableError,
  plantSource: () => "sql",
  registerState: async () => ({ status: "ready", at: "2026-12-05T00:00:00.000Z", how: "seed" }),
  getPlant: async () => {
    if (h.readError) throw new Error(h.readError);
    return structuredClone(h.register);
  },
  replacePlant: async (items: Equipment[], by: string | undefined, now: Date) => {
    if (h.replaceError) throw h.replaceError;
    h.register = structuredClone(items);
    return { status: "ready", hash: "set-by-plantSource", count: items.length, at: now.toISOString(), by, how: "import" };
  },
}));

import { hashOf } from "../backend/core/history.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { writeRegister } from "../backend/core/registerCsv.ts";
import { REGISTER_MODULE, importRegister } from "../backend/register.ts";
import { IMPORT_PREFIX, type ImportRecord } from "../backend/registerHistory.ts";

const demo = writeRegister(loadPlant());
const e101At = (barg: number) =>
  demo.replace("E-101,exchanger,Exchanger E-101,designPressure,10,", `E-101,exchanger,Exchanger E-101,designPressure,${barg},`);
const page = { moduleKey: REGISTER_MODULE, accountId: "acc-admin" };

function records(): ImportRecord[] {
  return [...h.props.entries()]
    .filter(([k]) => k.startsWith(IMPORT_PREFIX))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, v]) => (JSON.parse(v) as { v: ImportRecord }).v);
}

beforeEach(() => {
  h.props.clear();
  h.puts.length = 0;
  h.failPut = h.failList = h.readError = undefined;
  h.replaceError = undefined;
  h.register = loadPlant();
});

describe("the register's import history (F9)", () => {
  it("appends one record per import: account, time, old and new plant hash, and the diff", async () => {
    const before = hashOf(loadPlant());
    const r = await importRegister(e101At(25), "acc-admin", new Date("2026-12-05T10:00:00.000Z"));
    expect(r.errors).toEqual([]);
    expect(r.historyError).toBeUndefined();
    const [rec, ...rest] = records();
    expect(rest).toEqual([]);
    expect(rec).toMatchObject({
      at: "2026-12-05T10:00:00.000Z",
      by: "acc-admin",
      outcome: "imported",
      oldHash: before,
      newHash: hashOf(h.register),
      count: loadPlant().length,
      diff: { added: [], removed: [], changed: ["E-101"], unchanged: loadPlant().length - 1 },
    });
    expect(rec!.newHash).not.toBe(before);
  });

  it("keeps every import, not just the last, and chains the hashes", async () => {
    await importRegister(e101At(25), "acc-a", new Date("2026-12-05T10:00:00.000Z"));
    await importRegister(e101At(12), "acc-b", new Date("2026-12-05T11:00:00.000Z"));
    const [first, second] = records();
    expect([first!.by, second!.by]).toEqual(["acc-a", "acc-b"]);
    expect(second!.oldHash).toBe(first!.newHash);
    expect(second!.diff.changed).toEqual(["E-101"]);
  });

  it("is written by the app, under its own key, never as the user", async () => {
    await importRegister(e101At(25), "acc-admin");
    expect(h.puts).toHaveLength(1);
    expect(h.puts[0]!.key.startsWith(IMPORT_PREFIX)).toBe(true);
    expect(h.puts[0]!.as).toBeUndefined(); // jiraJson's default: as the app
  });

  it("records an import that failed after touching the register", async () => {
    h.replaceError = new Error("the register read back after the import does not match what was written");
    const r = await importRegister(e101At(25), "acc-admin");
    expect(r.errors[0]!.message).toMatch(/read back/);
    expect(records()).toMatchObject([{ outcome: "failed", by: "acc-admin", error: expect.stringMatching(/read back/) }]);
  });

  it("records nothing for a register with errors, or an import refused before anything was written", async () => {
    await importRegister("tag,kind\nP-1,pump", "acc-admin");
    h.replaceError = new h.RegisterUnavailableError("The plant is read from the bundled file.");
    const r = await importRegister(e101At(25), "acc-admin");
    expect(r.errors[0]!.message).toMatch(/bundled file/);
    expect(records()).toEqual([]);
  });

  it("records an unreadable register before the import as no old hash, with the reason", async () => {
    h.readError = "the equipment register no longer matches its last import or seed";
    await importRegister(e101At(25), "acc-admin");
    const [rec] = records();
    expect(rec!.oldHash).toBeUndefined();
    expect(rec!.oldError).toMatch(/no longer matches/);
    expect(rec!.diff.added).toHaveLength(loadPlant().length);
  });

  it("still reports the import done, with a warning, when the record cannot be written", async () => {
    h.failPut = "HTTP 500";
    const r = await importRegister(e101At(25), "acc-admin");
    expect(r.errors).toEqual([]);
    expect(r.state?.count).toBe(loadPlant().length);
    expect(r.historyError).toMatch(/import history could not be written: HTTP 500/);
  });

  it("shows the newest five imports on the admin page, newest first", async () => {
    for (let i = 0; i < 7; i++) await importRegister(e101At(11 + i), `acc-${i}`, new Date(Date.UTC(2026, 11, 5, i)));
    const s = (await h.defs["registerStatus"]!({ context: page })) as { imports: ImportRecord[] };
    expect(s.imports.map((r) => r.by)).toEqual(["acc-6", "acc-5", "acc-4", "acc-3", "acc-2"]);
  });

  it("goes through the resolver with the caller's account id", async () => {
    await h.defs["registerImport"]!({ payload: { csv: e101At(25) }, context: page });
    expect(records()[0]!.by).toBe("acc-admin");
  });

  it("still shows the register when the history cannot be read", async () => {
    h.failList = "HTTP 503";
    const s = (await h.defs["registerStatus"]!({ context: page })) as { count: number; importsError: string };
    expect(s.count).toBe(loadPlant().length);
    expect(s.importsError).toMatch(/HTTP 503/);
  });
});
