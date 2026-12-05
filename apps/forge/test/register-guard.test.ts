import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  defs: {} as Record<string, (req: { payload?: unknown; context?: unknown }) => Promise<unknown>>,
  /** What the mypermissions call does: answer with a body, or throw. */
  perms: async (): Promise<{ status: number; body: unknown }> => ({ status: 200, body: {} }),
  calls: [] as { path: string; as?: string }[],
}));

vi.mock("@forge/kvs", () => ({ kvs: { get: async () => undefined, set: async () => undefined } }));
vi.mock("@forge/sql", () => ({ migrationRunner: {}, sql: {} }));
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
  jiraJson: vi.fn(async (path: { value: string }, init: { as?: string } = {}) => {
    h.calls.push({ path: path.value, as: init.as });
    return h.perms();
  }),
}));

import { loadPlant } from "../backend/core/plant.ts";
import { writeRegister } from "../backend/core/registerCsv.ts";
import { NOT_ADMIN, NOT_ADMIN_PAGE, REGISTER_MODULE, callerIsJiraAdmin } from "../backend/register.ts";

const admin = { status: 200, body: { permissions: { ADMINISTER: { key: "ADMINISTER", havePermission: true } } } };
const notAdmin = { status: 200, body: { permissions: { ADMINISTER: { key: "ADMINISTER", havePermission: false } } } };
const page = { moduleKey: REGISTER_MODULE, accountId: "acc-1" };
const csv = writeRegister(loadPlant());
const RESOLVERS = ["registerStatus", "registerCheck", "registerImport", "registerExport"];

beforeEach(() => {
  h.calls.length = 0;
  h.perms = async () => admin;
});

describe("who may call the register resolvers (F8)", () => {
  it("asks Jira as the calling user, for ADMINISTER only", async () => {
    expect(await callerIsJiraAdmin()).toBe(true);
    expect(h.calls).toEqual([{ path: "/rest/api/3/mypermissions?permissions=ADMINISTER", as: "user" }]);
  });

  it.each(RESOLVERS)("%s refuses a call from another module without asking Jira", async (name) => {
    for (const context of [{ moduleKey: "margin-panel", accountId: "acc-1" }, {}, undefined]) {
      await expect(h.defs[name]!({ payload: { csv }, context })).rejects.toThrow(NOT_ADMIN_PAGE);
    }
    expect(h.calls).toEqual([]);
  });

  it.each(RESOLVERS)("%s refuses a user who is not a Jira administrator", async (name) => {
    h.perms = async () => notAdmin;
    await expect(h.defs[name]!({ payload: { csv }, context: page })).rejects.toThrow(NOT_ADMIN);
  });

  it.each(RESOLVERS)("%s refuses when the permission call fails", async (name) => {
    h.perms = async () => {
      throw new Error("GET /rest/api/3/mypermissions → HTTP 500");
    };
    await expect(h.defs[name]!({ payload: { csv }, context: page })).rejects.toThrow(NOT_ADMIN);
  });

  it("refuses an answer that is not a plain yes", async () => {
    for (const body of [undefined, {}, { permissions: {} }, { permissions: { ADMINISTER: { havePermission: "true" } } }, "<html>"]) {
      h.perms = async () => ({ status: 200, body });
      expect(await callerIsJiraAdmin()).toBe(false);
      await expect(h.defs["registerStatus"]!({ context: page })).rejects.toThrow(NOT_ADMIN);
    }
  });

  it("lets a Jira administrator on the admin page through", async () => {
    const status = (await h.defs["registerStatus"]!({ context: page })) as { source: string; count: number };
    expect(status).toMatchObject({ source: "bundled", count: loadPlant().length });
    const check = (await h.defs["registerCheck"]!({ payload: { csv }, context: page })) as { errors: unknown[]; count: number };
    expect(check.errors).toEqual([]);
    expect(check.count).toBe(loadPlant().length);
    const exported = (await h.defs["registerExport"]!({ context: page })) as { csv: string };
    expect(exported.csv).toBe(csv);
    // The bundled plant cannot be replaced, so an admin's import is refused for that reason, not for who they are.
    const imported = (await h.defs["registerImport"]!({ payload: { csv }, context: page })) as { errors: { message: string }[] };
    expect(imported.errors[0]!.message).toMatch(/MARGIN_PLANT_SOURCE=sql/);
    expect(h.calls.length).toBe(4);
  });
});
