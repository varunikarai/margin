/**
 * Stands in for @forge/bridge when the README shots render the real UI bundle outside
 * Jira: every resolver answer comes from fixtures.json (real engine, demo plant).
 *   ?f=<fixture>&theme=light|dark
 */
import fixtures from "./fixtures.json";

type Fixture = { moduleKey: string; issueKey?: string; answers: Record<string, unknown> };
const q = new URLSearchParams(location.search);
const f = (fixtures as Record<string, Fixture>)[q.get("f") ?? "panel-block"]!;
document.documentElement.dataset.colorMode = q.get("theme") === "dark" ? "dark" : "light";

const later = <T>(v: T, ms = Number(q.get("delay") ?? 0)) => new Promise<T>((r) => setTimeout(() => r(v), ms));

export const view = {
  getContext: async () => ({ moduleKey: f.moduleKey, siteUrl: "https://margin-demo.atlassian.net", extension: { issue: { key: f.issueKey } } }),
  theme: { enable: async () => undefined },
};
export const invoke = (key: string) => later(structuredClone(f.answers[key] ?? {}));
export const requestJira = async () => ({ ok: true, json: async () => ({ fields: { summary: "", issuetype: { name: "Change" } } }) });
export const events = { on: async () => ({ unsubscribe: () => undefined }) };
export const router = { open: async () => undefined };
