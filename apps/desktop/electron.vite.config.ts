import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// @mdless/core is TypeScript source in this repository, so it is bundled into
// the main process instead of being loaded from node_modules at runtime.
export default defineConfig({
  main: { build: { externalizeDeps: { exclude: ["@mdless/core"] } } },
  preload: {},
  renderer: { plugins: [react()] },
});
