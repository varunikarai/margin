import { view } from "@forge/bridge";
import { useEffect, useState } from "react";

type Mode = "light" | "dark";

const read = (): Mode => (document.documentElement.dataset.colorMode === "dark" ? "dark" : "light");

let enabled: Promise<void> | undefined;

/**
 * Jira's colour mode. `view.theme.enable()` (called once per frame) makes the host set
 * `data-color-mode` on <html> and keep it current; tokens.css swaps the token set on it.
 */
export function useTheme(): Mode {
  const [mode, setMode] = useState<Mode>(read);
  useEffect(() => {
    enabled ??= view.theme.enable().catch(() => undefined);
    const watch = new MutationObserver(() => setMode(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-mode"] });
    return () => watch.disconnect();
  }, []);
  return mode;
}
