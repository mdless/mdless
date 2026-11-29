import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

// Reads the URL of the "origin" remote from .git/config, without running git.
export async function readOriginUrl(repoPath: string): Promise<string | null> {
  let config: string;
  try {
    config = await readFile(join(repoPath, ".git", "config"), "utf8");
  } catch {
    return null;
  }
  const section = config.split(/^\[/m).find((part) => part.startsWith('remote "origin"]'));
  const match = section?.match(/^\s*url\s*=\s*(.+)$/m);
  return match ? match[1].trim() : null;
}

// "git@github.com:mdless/mdless.git" and "https://github.com/mdless/mdless"
// both give "mdless/mdless". Returns null for a remote that is not on GitHub.
export function githubSlug(remoteUrl: string | null): string | null {
  if (!remoteUrl) return null;
  const match = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

// The last time something happened in the repository: a commit, a checkout or
// a pull all write to .git/logs/HEAD. Falls back to .git/HEAD.
export async function lastActivity(repoPath: string): Promise<number> {
  for (const file of [join(".git", "logs", "HEAD"), join(".git", "index"), join(".git", "HEAD")]) {
    try {
      return (await stat(join(repoPath, file))).mtimeMs;
    } catch {}
  }
  return 0;
}
