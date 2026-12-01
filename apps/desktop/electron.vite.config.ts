import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Bundled into the main process instead of loaded from node_modules at
// runtime: @mdless/core is TypeScript source in this repository, and the Agent
// SDK ships as ES modules only, which the CommonJS main process cannot require.
export default defineConfig({
  main: { build: { externalizeDeps: { exclude: ["@mdless/core", "@anthropic-ai/claude-agent-sdk"] } } },
  preload: {},
  renderer: { plugins: [react()] },
});
