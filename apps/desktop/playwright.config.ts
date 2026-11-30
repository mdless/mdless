import { defineConfig } from "@playwright/test";

// End-to-end tests: they start the built app (out/) with Electron and use it
// like a user. Run them with `bun run e2e`, which builds first.
export default defineConfig({
  testDir: "e2e",
  // Not *.test.ts or *.spec.ts, so `bun test` leaves these files alone.
  testMatch: "*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // Each test opens its own window: one at a time keeps them stable.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
});
