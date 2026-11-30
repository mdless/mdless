import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { githubSlug } from "./git.ts";

const execFileAsync = promisify(execFile);

// The orphan branch that holds PR evidence (screenshots, diagrams), so the
// images never end up in the diff of the PR itself.
export const EVIDENCE_BRANCH = "mdless-evidence";

// Where Chrome or Chromium usually lives on macOS and Linux.
export const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
];

// The first Chrome found. MDLESS_CHROME wins over the default paths.
export function findChrome(
  candidates: string[] = CHROME_PATHS,
  exists: (path: string) => boolean = existsSync,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const all = env.MDLESS_CHROME ? [env.MDLESS_CHROME, ...candidates] : candidates;
  return all.find((path) => exists(path)) ?? null;
}

export type RenderOptions = { width?: number; height?: number; chromePath?: string; searchPaths?: string[] };

// Renders a local HTML file to a PNG with headless Chrome.
export async function renderHtmlToPng(htmlPath: string, outPng: string, options: RenderOptions = {}): Promise<string> {
  const { width = 1200, height = 800 } = options;
  const chrome = options.chromePath ?? findChrome(options.searchPaths);
  if (!chrome) {
    throw new Error(
      "Chrome or Chromium not found. Install Google Chrome, or set MDLESS_CHROME to the path of a Chromium-based browser.",
    );
  }
  const html = resolve(htmlPath);
  if (!existsSync(html)) throw new Error(`HTML file not found: ${htmlPath}`);
  const out = resolve(outPng);
  await mkdir(dirname(out), { recursive: true });
  await execFileAsync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      `--screenshot=${out}`,
      `--window-size=${width},${height}`,
      pathToFileURL(html).href,
    ],
    { timeout: 60_000 },
  );
  if (!existsSync(out)) throw new Error(`Chrome did not write ${outPng}`);
  return out;
}

// https://github.com/<owner>/<repo>/raw/mdless-evidence/<prBranch>/<file>
export function evidenceUrl(slug: string, prBranch: string, file: string): string {
  const path = [...prBranch.split("/"), file].map(encodeURIComponent).join("/");
  return `https://github.com/${slug}/raw/${EVIDENCE_BRANCH}/${path}`;
}

// The reverse of evidenceUrl: { slug, path } inside the evidence branch.
export function parseEvidenceUrl(url: string): { slug: string; path: string } | null {
  const match = url.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/raw\/mdless-evidence\/([^\s?#)]+)$/);
  if (!match) return null;
  const path = match[2].split("/").map(decodeURIComponent).join("/");
  if (path.split("/").includes("..")) return null;
  return { slug: match[1], path };
}

// Replaces the evidence image URLs in Markdown with what `load` gives for them
// (eg data URLs), so images from private repositories show without a login.
export async function inlineEvidenceImages(
  markdown: string,
  load: (slug: string, path: string) => Promise<string | null>,
): Promise<string> {
  const pattern = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/raw\/mdless-evidence\/[^\s?#)"']+/g;
  const urls = [...new Set(markdown.match(pattern) ?? [])];
  const loaded = new Map<string, string>();
  await Promise.all(
    urls.map(async (url) => {
      const parsed = parseEvidenceUrl(url);
      if (!parsed) return;
      const replacement = await load(parsed.slug, parsed.path).catch(() => null);
      if (replacement) loaded.set(url, replacement);
    }),
  );
  return markdown.replace(pattern, (url) => loaded.get(url) ?? url);
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, env: env ?? process.env, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

export type PublishOptions = { remote?: string; message?: string };

// Commits the files to <prBranch>/ on the orphan mdless-evidence branch and
// pushes it. Uses a temporary index, so the worktree and the PR branch are
// never touched. Returns one raw GitHub URL per file.
export async function publishEvidence(
  repoPath: string,
  prBranch: string,
  files: string[],
  options: PublishOptions = {},
): Promise<string[]> {
  const { remote = "origin" } = options;
  if (files.length === 0) throw new Error("No files to publish.");
  for (const file of files) if (!existsSync(file)) throw new Error(`File not found: ${file}`);
  const names = files.map((file) => basename(file));
  if (new Set(names).size !== names.length) throw new Error("Two files have the same name.");

  const remoteUrl = await git(repoPath, ["config", "--get", `remote.${remote}.url`]).catch(() => "");
  const slug = githubSlug(remoteUrl || null);
  if (!slug) throw new Error(`The "${remote}" remote is not a GitHub repository.`);

  const tmp = await mkdtemp(join(tmpdir(), "mdless-evidence-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
  const trackingRef = `refs/remotes/${remote}/${EVIDENCE_BRANCH}`;
  try {
    // Two tries: someone else may push to the branch between fetch and push.
    for (let attempt = 0; ; attempt++) {
      await rm(env.GIT_INDEX_FILE, { force: true });
      await git(repoPath, ["fetch", remote, `+refs/heads/${EVIDENCE_BRANCH}:${trackingRef}`]).catch(() => "");
      const parent = await git(repoPath, ["rev-parse", "--verify", "--quiet", trackingRef]).catch(() => "");

      await git(repoPath, parent ? ["read-tree", parent] : ["read-tree", "--empty"], env);
      for (let i = 0; i < files.length; i++) {
        const blob = await git(repoPath, ["hash-object", "-w", resolve(files[i])]);
        await git(repoPath, ["update-index", "--add", "--cacheinfo", `100644,${blob},${prBranch}/${names[i]}`], env);
      }
      const tree = await git(repoPath, ["write-tree"], env);
      const message = options.message ?? `evidence: ${prBranch}`;
      const commit = await git(repoPath, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]);
      try {
        await git(repoPath, ["push", remote, `${commit}:refs/heads/${EVIDENCE_BRANCH}`]);
        await git(repoPath, ["update-ref", trackingRef, commit]).catch(() => "");
        break;
      } catch (err) {
        if (attempt >= 1) throw err;
      }
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return names.map((name) => evidenceUrl(slug, prBranch, name));
}

// The folder in a worktree where agents keep evidence before publishing it.
export const EVIDENCE_DIR = ".mdless-evidence";

// Adds .mdless-evidence/ to .git/info/exclude, so `git add -A` skips it even
// in repositories whose .gitignore does not list it.
export async function excludeEvidenceDir(repoPath: string): Promise<void> {
  const excludePath = resolve(repoPath, await git(repoPath, ["rev-parse", "--git-path", "info/exclude"]));
  const entry = `${EVIDENCE_DIR}/`;
  const existing = existsSync(excludePath) ? await readFile(excludePath, "utf8") : "";
  if (existing.split("\n").some((line) => line.trim() === entry)) return;
  await mkdir(dirname(excludePath), { recursive: true });
  const prefix = !existing || existing.endsWith("\n") ? "" : "\n";
  await appendFile(excludePath, `${prefix}${entry}\n`);
}

// The branch checked out in the repository, eg "mdless/my-task".
export async function currentBranch(repoPath: string): Promise<string> {
  const branch = await git(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!branch || branch === "HEAD") throw new Error("Not on a branch.");
  return branch;
}
