import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mdlessHome } from "./home.ts";

export type Theme = "system" | "light" | "dark";

export const THEMES: readonly Theme[] = ["system", "light", "dark"];

export type Settings = { theme: Theme };

const DEFAULT_SETTINGS: Settings = { theme: "system" };

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

export function settingsFile(home = mdlessHome()): string {
  return join(home, "settings.json");
}

// App-wide preferences. A missing or broken file gives the defaults.
export async function readSettings(home = mdlessHome()): Promise<Settings> {
  try {
    const data = JSON.parse(await readFile(settingsFile(home), "utf8"));
    return { theme: isTheme(data?.theme) ? data.theme : DEFAULT_SETTINGS.theme };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function writeSettings(changes: Partial<Settings>, home = mdlessHome()): Promise<Settings> {
  const next = { ...(await readSettings(home)), ...changes };
  await mkdir(home, { recursive: true });
  await writeFile(settingsFile(home), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}
