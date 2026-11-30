import { readdir, rename, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// The folder where mdless keeps its data: one folder per project, with the
// tasks of that project inside. MDLESS_HOME overrides it, for tests and demos.
export function mdlessHome(): string {
  return process.env.MDLESS_HOME ?? join(homedir(), ".mdless");
}

export function projectsDir(home = mdlessHome()): string {
  return join(home, "projects");
}

// The folder of a project's tasks: one Markdown file per task.
export function tasksDir(projectSlug: string, home = mdlessHome()): string {
  return join(projectsDir(home), projectSlug, "tasks");
}

// Tasks used to live in projects/<slug>/plans/. Renames that folder to tasks/
// in every project that has plans/ and no tasks/ yet (or an empty one), so old
// data moves over.
export async function migrateTasksFolders(home = mdlessHome()): Promise<void> {
  let slugs: string[];
  try {
    slugs = await readdir(projectsDir(home));
  } catch {
    return;
  }
  for (const slug of slugs) {
    const from = join(projectsDir(home), slug, "plans");
    const to = tasksDir(slug, home);
    if (!(await isDir(from))) continue;
    // rmdir only removes an empty folder. A tasks/ folder with files stays.
    if ((await exists(to)) && !(await rmdir(to).then(() => true, () => false))) continue;
    // One broken project must not keep the app from starting.
    await rename(from, to).catch((error) => console.error(`Could not move ${from} to ${to}:`, error));
  }
}

async function isDir(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isDirectory(), () => false);
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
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
