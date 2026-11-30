import { execFile } from "node:child_process";
import { access, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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

export type SyncDefaultBranchResult = {
  branch: string;
  outcome: "updated" | "rebased" | "dirty" | "conflict" | "no-remote";
  worktreeRemoved: boolean;
};

async function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, env: env ?? process.env });
  return stdout.trim();
}

async function resolveDefaultBranch(repoPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  try {
    const ref = await runGit(repoPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], env);
    if (ref.startsWith("origin/")) return ref.slice("origin/".length);
    if (ref) return ref;
  } catch {
    // origin/HEAD may not be configured on bare/local remotes.
  }
  for (const candidate of ["main", "master"]) {
    try {
      await runGit(repoPath, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`], env);
      return candidate;
    } catch {}
  }
  try {
    return (await runGit(repoPath, ["symbolic-ref", "--short", "HEAD"], env)) || "main";
  } catch {
    return "main";
  }
}

// Fetches origin, updates the repository's local default branch (fast-forward or
// clean rebase when local commits exist, aborting on conflict and never touching
// dirty working trees), and optionally removes the merged task worktree.
export async function syncLocalDefaultBranch(
  repoPath: string,
  options?: { worktreePath?: string | null; mergedBranch?: string | null; env?: NodeJS.ProcessEnv },
): Promise<SyncDefaultBranchResult> {
  const env = options?.env;
  let worktreeRemoved = false;
  let branchToDelete = options?.mergedBranch ?? null;

  if (options?.worktreePath && resolve(options.worktreePath) !== resolve(repoPath)) {
    const wt = options.worktreePath;
    let exists = false;
    try {
      await access(wt);
      exists = true;
    } catch {}
    if (exists) {
      if (!branchToDelete) {
        branchToDelete = await runGit(wt, ["symbolic-ref", "--short", "HEAD"], env).catch(() => null);
      }
      try {
        await runGit(repoPath, ["worktree", "remove", "--force", wt], env);
        worktreeRemoved = true;
      } catch {}
    }
    await runGit(repoPath, ["worktree", "prune"], env).catch(() => "");
  }

  try {
    await runGit(repoPath, ["fetch", "origin", "--prune"], env);
  } catch {
    return { branch: "main", outcome: "no-remote", worktreeRemoved };
  }

  const defaultBranch = await resolveDefaultBranch(repoPath, env);

  if (branchToDelete && branchToDelete !== defaultBranch) {
    await runGit(repoPath, ["branch", "-D", branchToDelete], env).catch(() => "");
  }

  const currentBranch = await runGit(repoPath, ["symbolic-ref", "--short", "HEAD"], env).catch(() => null);

  if (currentBranch === defaultBranch) {
    const dirty = await runGit(repoPath, ["status", "--porcelain"], env).catch(() => "");
    if (dirty.length > 0) {
      return { branch: defaultBranch, outcome: "dirty", worktreeRemoved };
    }
    try {
      await runGit(repoPath, ["merge", "--ff-only", `origin/${defaultBranch}`], env);
      return { branch: defaultBranch, outcome: "updated", worktreeRemoved };
    } catch {
      try {
        await runGit(repoPath, ["rebase", `origin/${defaultBranch}`], env);
        return { branch: defaultBranch, outcome: "rebased", worktreeRemoved };
      } catch {
        await runGit(repoPath, ["rebase", "--abort"], env).catch(() => "");
        return { branch: defaultBranch, outcome: "conflict", worktreeRemoved };
      }
    }
  }

  try {
    await runGit(repoPath, ["fetch", "origin", `${defaultBranch}:${defaultBranch}`], env);
    return { branch: defaultBranch, outcome: "updated", worktreeRemoved };
  } catch {
    return { branch: defaultBranch, outcome: "conflict", worktreeRemoved };
  }
}
