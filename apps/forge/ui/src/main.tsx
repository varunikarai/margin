/**
 * The one Custom UI entry for every Margin UI module: read the module key from the
 * bridge context and render that module's screen.
 */
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans-condensed/latin-500.css";
import "@fontsource/ibm-plex-sans-condensed/latin-600.css";
import "@fontsource/ibm-plex-sans-condensed/latin-700.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "./tokens.css";
import "./base.css";

import { view } from "@forge/bridge";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Route, routeFor } from "./route";
import { Explorer } from "./screens/Explorer";
import { Panel } from "./screens/Panel";
import { Register } from "./screens/Register";
import { useTheme } from "./useTheme";

function Screen({ route }: { route: Route }) {
  useTheme();
  switch (route) {
    case "explorer":
      return <Explorer />;
    case "panel":
      return <Panel mode="panel" />;
    case "context":
      return <Panel mode="context" />;
    case "register":
      return <Register />;
    default:
      return <p className="screen-message">This Margin view is not available here.</p>;
  }
}

const root = createRoot(document.getElementById("root")!);
view.getContext().then(
  (ctx) => root.render(<StrictMode><Screen route={routeFor(ctx.moduleKey)} /></StrictMode>),
  () => root.render(<Screen route="unknown" />),
);
