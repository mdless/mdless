import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { githubSlug, lastActivity, readOriginUrl } from "./git.ts";

export type FoundRepo = {
  path: string;
  name: string;
  remote: string | null;
  github: string | null;
  lastActivity: number;
};

// Folders that never hold a project of the user, or hold too many files to walk.
const SKIPPED = new Set([
  "node_modules",
  "vendor",
  "Library",
  "Applications",
  "Pictures",
  "Music",
  "Movies",
  "Public",
  "snap",
  "go",
  "target",
  "dist",
  "build",
  "tmp",
]);

// Finds the git repositories under the given folders, the most recent first.
// It does not go into a repository (so submodules and vendored repos are left
// out), into hidden folders (caches, and the worktrees that agents create), or
// deeper than maxDepth.
export async function findGitRepos(
  roots: string[] = [homedir()],
  { maxDepth = 4 }: { maxDepth?: number } = {},
): Promise<FoundRepo[]> {
  const paths: string[] = [];

  async function walk(dir: string, depth: number) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // A .git folder marks a repository. A .git file marks a worktree or a
    // submodule: those belong to another repository, so they are left out.
    const git = entries.find((entry) => entry.name === ".git");
    if (git) {
      if (git.isDirectory()) paths.push(dir);
      return;
    }
    if (depth >= maxDepth) return;
    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED.has(entry.name))
        .map((entry) => walk(join(dir, entry.name), depth + 1)),
    );
  }

  for (const root of roots) {
    try {
      if ((await stat(root)).isDirectory()) await walk(root, 0);
    } catch {}
  }

  const repos = await Promise.all(
    [...new Set(paths)].map(async (path) => {
      const remote = await readOriginUrl(path);
      return {
        path,
        name: basename(path),
        remote,
        github: githubSlug(remote),
        lastActivity: await lastActivity(path),
      };
    }),
  );
  return repos.sort((a, b) => b.lastActivity - a.lastActivity);
}
