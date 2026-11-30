import { homedir } from "node:os";
import { join } from "node:path";

// The folder where mdless keeps its data: one folder per project, with the
// plans of that project inside. MDLESS_HOME overrides it, for tests and demos.
export function mdlessHome(): string {
  return process.env.MDLESS_HOME ?? join(homedir(), ".mdless");
}

export function projectsDir(home = mdlessHome()): string {
  return join(home, "projects");
}

export function worktreesDir(home = mdlessHome()): string {
  return join(home, "worktrees");
}

export function runsDir(home = mdlessHome()): string {
  return join(home, "runs");
}

// Shows a path with ~ for the home folder, as people read it.
export function tildify(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}
