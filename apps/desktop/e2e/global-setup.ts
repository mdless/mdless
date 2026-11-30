import { rm } from "node:fs/promises";
import { SCREENSHOTS_DIR } from "./fixtures";

// Starts each run with no screenshots, so none are left from removed tests.
export default async function globalSetup() {
  await rm(SCREENSHOTS_DIR, { recursive: true, force: true });
}
