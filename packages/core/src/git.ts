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
  branch: string | null;
  outcome: "updated" | "rebased" | "dirty" | "conflict" | "no-remote" | "unknown-branch";
  worktreeRemoved: boolean;
  worktreeSkipReason?: "dirty" | "unpushed" | "branch-mismatch";
};

async function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, env: env ?? process.env });
  return stdout.trim();
}

export async function resolveDefaultBranch(repoPath: string, env?: NodeJS.ProcessEnv): Promise<string | null> {
  // Refresh origin/HEAD from remote when reachable so renamed/non-main default branches stay accurate.
  await runGit(repoPath, ["remote", "set-head", "origin", "--auto"], env).catch(() => "");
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
  return null;
}

// Fetches origin, updates the repository's local default branch (fast-forward or
// clean rebase when local commits exist, aborting on conflict and never touching
// dirty working trees), and safely removes the merged task worktree only when it
// matches the task's recorded branch with no uncommitted edits or unpushed commits.
export async function syncLocalDefaultBranch(
  repoPath: string,
  options?: {
    worktreePath?: string | null;
    mergedBranch?: string | null;
    mergedHeadSha?: string | null;
    defaultBranch?: string | null;
    env?: NodeJS.ProcessEnv;
  },
): Promise<SyncDefaultBranchResult> {
  const env = options?.env;
  let worktreeRemoved = false;
  let worktreeSkipReason: SyncDefaultBranchResult["worktreeSkipReason"];

  try {
    await runGit(repoPath, ["fetch", "origin", "--prune"], env);
  } catch {
    return { branch: options?.defaultBranch ?? null, outcome: "no-remote", worktreeRemoved };
  }

  const defaultBranch = options?.defaultBranch || (await resolveDefaultBranch(repoPath, env));
  if (!defaultBranch) {
    return { branch: null, outcome: "unknown-branch", worktreeRemoved };
  }

  if (options?.worktreePath && resolve(options.worktreePath) !== resolve(repoPath)) {
    const wt = options.worktreePath;
    let exists = false;
    try {
      await access(wt);
      exists = true;
    } catch {}
    if (exists) {
      const wtBranch = await runGit(wt, ["symbolic-ref", "--short", "HEAD"], env).catch(() => null);
      const expectedBranch = options.mergedBranch?.trim() || null;
      if (!expectedBranch || !wtBranch || wtBranch !== expectedBranch || wtBranch === defaultBranch) {
        worktreeSkipReason = "branch-mismatch";
      } else {
        const wtDirty = await runGit(wt, ["status", "--porcelain"], env).catch(() => "dirty");
        if (wtDirty.length > 0) {
          worktreeSkipReason = "dirty";
        } else {
          // Verify the local branch tip contains no unpushed commits beyond what was merged.
          const wtHead = await runGit(wt, ["rev-parse", "HEAD"], env).catch(() => "");
          let verifiedMerged = false;
          if (options.mergedHeadSha) {
            if (wtHead && wtHead === options.mergedHeadSha) {
              verifiedMerged = true;
            } else if (wtHead) {
              try {
                await runGit(wt, ["merge-base", "--is-ancestor", wtHead, options.mergedHeadSha], env);
                verifiedMerged = true;
              } catch {}
            }
          } else {
            // Without an explicit PR head SHA, only treat the tip as safe if it is already
            // an ancestor of origin/<defaultBranch> or still-present origin/<expectedBranch>.
            for (const ref of [`refs/remotes/origin/${defaultBranch}`, `refs/remotes/origin/${expectedBranch}`]) {
              try {
                await runGit(repoPath, ["show-ref", "--verify", "--quiet", ref], env);
                await runGit(wt, ["merge-base", "--is-ancestor", wtHead, ref], env);
                verifiedMerged = true;
                break;
              } catch {}
            }
          }

          if (!verifiedMerged) {
            worktreeSkipReason = "unpushed";
          } else {
            try {
              await runGit(repoPath, ["worktree", "remove", wt], env);
              worktreeRemoved = true;
              await runGit(repoPath, ["worktree", "prune"], env).catch(() => "");
              await runGit(repoPath, ["branch", "-D", expectedBranch], env).catch(() => "");
            } catch {
              worktreeSkipReason = "dirty";
            }
          }
        }
      }
    }
  }

  const currentBranch = await runGit(repoPath, ["symbolic-ref", "--short", "HEAD"], env).catch(() => null);

  if (currentBranch === defaultBranch) {
    const dirty = await runGit(repoPath, ["status", "--porcelain"], env).catch(() => "");
    if (dirty.length > 0) {
      return { branch: defaultBranch, outcome: "dirty", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
    }
    try {
      await runGit(repoPath, ["merge", "--ff-only", `origin/${defaultBranch}`], env);
      return { branch: defaultBranch, outcome: "updated", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
    } catch {
      try {
        await runGit(repoPath, ["rebase", `origin/${defaultBranch}`], env);
        return { branch: defaultBranch, outcome: "rebased", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
      } catch {
        await runGit(repoPath, ["rebase", "--abort"], env).catch(() => "");
        return { branch: defaultBranch, outcome: "conflict", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
      }
    }
  }

  try {
    await runGit(repoPath, ["fetch", "origin", `${defaultBranch}:${defaultBranch}`], env);
    return { branch: defaultBranch, outcome: "updated", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
  } catch {
    return { branch: defaultBranch, outcome: "conflict", worktreeRemoved, ...(worktreeSkipReason ? { worktreeSkipReason } : {}) };
  }
}
