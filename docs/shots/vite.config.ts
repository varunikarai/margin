// The real UI bundle (apps/forge/ui) with @forge/bridge swapped for the shots bridge.
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here("../../apps/forge/ui"),
  plugins: [react()],
  resolve: { alias: { "@forge/bridge": here("./bridge.ts") } },
  server: { port: 5199, strictPort: true, fs: { allow: [here("../..")] } },
});
