/** The screen each Forge module renders. Every Margin UI module points at the one `ui` resource. */
export type Route = "panel" | "context" | "explorer" | "register" | "unknown";

const ROUTES: Record<string, Route> = {
  "margin-verdict-panel": "panel",
  "margin-verdict-context": "context",
  "margin-explorer": "explorer",
  "margin-register": "register",
};

export const routeFor = (moduleKey: string): Route => ROUTES[moduleKey] ?? "unknown";
