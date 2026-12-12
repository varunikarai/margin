// Custom UI build: one bundle for every Margin UI module, written to static/ui,
// which the manifest's `ui` resource points at.
// - base "./": Forge serves the resource from a path it chooses, so asset URLs stay relative.
// - cssCodeSplit false: one stylesheet file, linked from index.html, never an inline <style>
//   (Forge's default CSP blocks inline styles).
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../static/ui",
    emptyOutDir: true,
    cssCodeSplit: false,
    // Fonts stay files in the bundle (no data: URIs inside the stylesheet).
    assetsInlineLimit: 0,
  },
});
