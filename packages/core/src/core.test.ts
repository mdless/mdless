import { execFile } from "node:child_process";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { readAsset, saveAsset } from "./assets.ts";
import { claudeCommand } from "./claude.ts";
import { findGitRepos } from "./discover.ts";
import {
  evidenceUrl,
  findChrome,
  inlineEvidenceImages,
  parseEvidenceUrl,
  publishEvidence,
  renderHtmlToPng,
} from "./evidence.ts";
import { githubSlug, syncLocalDefaultBranch } from "./git.ts";
import { migrateTasksFolders } from "./home.ts";
import {
  createTask,
  deleteTask,
  extractPlanImages,
  listTasks,
  mergeGeneratedPlan,
  parseTask,
  readPlanAsset,
  sanitizePlanTitle,
  togglePlanStep,
  updateTaskFrontMatter,
  updateTaskStatus,
  updatePlanTitle,
} from "./tasks.ts";
import { addProject, dismissProjectSource, listProjects, removeProject, resolveProjectSources, updateProjectSources } from "./projects.ts";
import { readSettings, settingsFile, writeSettings } from "./settings.ts";
import { buildSourcesSyncPrompt, parseClaudeSyncOutput, syncProjectSources } from "./sources.ts";

let dir: string;
let home: string;

async function makeRepo(path: string, remote?: string) {
  await mkdir(join(path, ".git"), { recursive: true });
  await writeFile(join(path, ".git", "HEAD"), "ref: refs/heads/main\n");
  if (remote) await writeFile(join(path, ".git", "config"), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${remote}\n`);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mdless-core-"));
  home = join(dir, "mdless-home");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("githubSlug", () => {
  test("reads SSH and HTTPS remotes", () => {
    expect(githubSlug("git@github.com:mdless/mdless.git")).toBe("mdless/mdless");
    expect(githubSlug("https://github.com/mdless/mdless")).toBe("mdless/mdless");
    expect(githubSlug("https://gitlab.com/a/b.git")).toBeNull();
    expect(githubSlug(null)).toBeNull();
  });
});

describe("findGitRepos", () => {
  test("finds repositories and skips nested, hidden and worktree ones", async () => {
    const code = join(dir, "code");
    await makeRepo(join(code, "app"), "git@github.com:acme/app.git");
    await makeRepo(join(code, "app", "vendor-lib")); // inside a repository
    await makeRepo(join(code, "group", "api"));
    await makeRepo(join(code, ".cache", "hidden"));
    await makeRepo(join(code, "node_modules", "pkg"));
    await mkdir(join(code, "worktree"), { recursive: true });
    await writeFile(join(code, "worktree", ".git"), "gitdir: /somewhere\n");

    const repos = await findGitRepos([code]);
    expect(repos.map((repo) => repo.name).sort()).toEqual(["api", "app"]);
    expect(repos.find((repo) => repo.name === "app")?.github).toBe("acme/app");
  });

  test("stops at maxDepth", async () => {
    await makeRepo(join(dir, "a", "b", "c", "deep"));
    expect(await findGitRepos([dir], { maxDepth: 2 })).toEqual([]);
    expect((await findGitRepos([dir], { maxDepth: 4 })).length).toBe(1);
  });
});

describe("projects", () => {
  test("adds, lists and removes projects in the mdless home", async () => {
    const repo = join(dir, "code", "My App");
    await makeRepo(repo, "https://github.com/acme/my-app.git");

    const project = await addProject(repo, home);
    expect(project.slug).toBe("my-app");
    expect(project.github).toBe("acme/my-app");
    expect(await addProject(repo, home)).toEqual(project);

    const other = join(dir, "other", "my-app");
    await makeRepo(other);
    expect((await addProject(other, home)).slug).toBe("my-app-2");

    expect((await listProjects(home)).map((p) => p.slug)).toEqual(["my-app", "my-app-2"]);
    await removeProject("my-app", home);
    expect((await listProjects(home)).map((p) => p.slug)).toEqual(["my-app-2"]);
  });
});

describe("parseTask", () => {
  test("reads the title, status, phases and steps", () => {
    const task = parseTask(
      [
        "---",
        "status: build",
        "source: sentry",
        "---",
        "",
        "# Fix the rounding of share amounts",
        "",
        "Some context.",
        "",
        "## Phase 1 · Data",
        "- [x] Add the column",
        "- [ ] Backfill rows",
        "",
        "## Notes",
        "Nothing to do here.",
        "",
        "## Phase 2 · UI",
        "  - [X] Show the amount",
      ].join("\n"),
    );
    expect(task.title).toBe("Fix the rounding of share amounts");
    expect(task.status).toBe("build");
    expect(task.source).toBe("sentry");
    expect(task.phases.map((phase) => phase.title)).toEqual(["Phase 1 · Data", "Phase 2 · UI"]);
    expect([task.stepsDone, task.stepsTotal]).toEqual([2, 3]);
  });

  test("falls back to the backlog and the file name", () => {
    const task = parseTask("- [ ] one task\n", "add-csv-export.md");
    expect(task.title).toBe("add csv export");
    expect(task.status).toBe("backlog");
    expect(task.phases).toEqual([{ title: "Tasks", steps: [{ text: "one task", done: false }] }]);
  });

  test("ignores an unknown status", () => {
    expect(parseTask("---\nstatus: maybe\n---\n# A\n").status).toBe("backlog");
  });
});

describe("tasks", () => {
  test("creates a task and lists the tasks of every project", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);

    const file = await createTask(project.slug, "Add a CSV export", home);
    expect(file.endsWith(join("app", "tasks", "add-a-csv-export.md"))).toBe(true);
    expect(await readFile(file, "utf8")).toContain("status: backlog");
    const second = await createTask(project.slug, "Add a CSV export", home);
    expect(second.endsWith("add-a-csv-export-2.md")).toBe(true);

    const tasks = await listTasks(home);
    expect(tasks.length).toBe(2);
    expect(tasks[0]).toMatchObject({ project: "app", title: "Add a CSV export", status: "backlog", source: "manual" });
  });

  test("deletes a task and refuses paths outside the tasks", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);
    const file = await createTask(project.slug, "Remove me", home);
    const kept = await createTask(project.slug, "Keep me", home);

    await deleteTask(file, home);
    const tasks = await listTasks(home);
    expect(tasks.map((p) => p.file)).toEqual([kept]);

    const outside = join(dir, "outside.md");
    await writeFile(outside, "# Outside\n");
    await expect(deleteTask(outside, home)).rejects.toThrow();
    await expect(deleteTask(join(home, "projects", "..", "x.md"), home)).rejects.toThrow();
    await expect(deleteTask(join(home, "projects", "app", "project.json"), home)).rejects.toThrow();
    expect(await readFile(outside, "utf8")).toContain("Outside");
  });

  test("moves the old plans/ folder of each project to tasks/", async () => {
    const projects = join(home, "projects");
    await mkdir(join(projects, "no-project", "plans"), { recursive: true });
    await writeFile(join(projects, "no-project", "plans", "fix-login.md"), "# Fix login\n");
    await mkdir(join(projects, "both", "plans"), { recursive: true });
    await mkdir(join(projects, "both", "tasks"), { recursive: true });
    await writeFile(join(projects, "both", "plans", "stale.md"), "# Stale\n");
    await writeFile(join(projects, "both", "tasks", "new.md"), "# New\n");
    await mkdir(join(projects, "empty", "plans"), { recursive: true });
    await mkdir(join(projects, "empty", "tasks"), { recursive: true });
    await writeFile(join(projects, "empty", "plans", "old.md"), "# Old\n");

    await migrateTasksFolders(home);
    await migrateTasksFolders(home);

    expect(await readFile(join(projects, "no-project", "tasks", "fix-login.md"), "utf8")).toBe("# Fix login\n");
    await expect(access(join(projects, "no-project", "plans"))).rejects.toThrow();
    // An empty tasks/ folder is replaced. One with files is left alone.
    expect(await readFile(join(projects, "empty", "tasks", "old.md"), "utf8")).toBe("# Old\n");
    expect(await readFile(join(projects, "both", "plans", "stale.md"), "utf8")).toBe("# Stale\n");
    expect(await readFile(join(projects, "both", "tasks", "new.md"), "utf8")).toBe("# New\n");
    expect((await listTasks(home)).map((t) => t.slug)).toEqual(["fix-login"]);
  });

  test("saves pasted images in generic ~/.mdless/assets store with deduplication", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);

    const png = new Uint8Array([137, 80, 78, 71]);
    const jpg = new Uint8Array([255, 216, 255]);
    const file = await createTask(project.slug, "Fix modal layout", {
      home,
      images: [
        { name: "bug.png", mimeType: "image/png", data: png },
        { mimeType: "image/jpeg", data: jpg },
      ],
    });

    const content = await readFile(file, "utf8");
    const refs = extractPlanImages(content);
    expect(refs.length).toBe(2);
    expect(refs[0].alt).toBe("bug");
    expect(refs[0].path).toMatch(/^asset:\/\/[0-9a-f]{16}\.png$/);
    expect(refs[1].alt).toBe("Image 2");
    expect(refs[1].path).toMatch(/^asset:\/\/[0-9a-f]{16}\.jpg$/);

    // Content-addressed deduplication: saving the same bytes returns the same key.
    const dup = await saveAsset({ mimeType: "image/png", data: png }, home);
    expect(dup.ref).toBe(refs[0].path);

    const direct = await readAsset(refs[0].path, home);
    expect(direct?.mimeType).toBe("image/png");
    expect(direct?.data).toEqual(png);

    const viaPlan = await readPlanAsset(file, refs[1].path, home);
    expect(viaPlan?.mimeType).toBe("image/jpeg");
    expect(viaPlan?.data).toEqual(jpg);

    expect(await readAsset("asset://../../../etc/passwd", home)).toBeNull();
    expect(await readPlanAsset(file, "../../../etc/passwd", home)).toBeNull();
    expect((await listTasks(home)).length).toBe(1);
  });

  test("updates status, front matter fields, and toggles task checkboxes in markdown", () => {
    const raw = "---\nstatus: backlog\nsource: manual\n---\n\n# Demo\n\n- [ ] First\n- [x] Second\n";
    expect(updateTaskStatus(raw, "build")).toContain("status: build");
    expect(updateTaskStatus("# No front matter\n", "plan")).toMatch(/^---\nstatus: plan\n---/);
    const withBuild = updateTaskFrontMatter(raw, {
      status: "build",
      branch: "mdless/demo",
      worktree: "/tmp/wt/demo",
      pr: "https://github.com/mdless/mdless/pull/12",
    });
    const parsed = parseTask(withBuild);
    expect(parsed.status).toBe("build");
    expect(parsed.branch).toBe("mdless/demo");
    expect(parsed.worktree).toBe("/tmp/wt/demo");
    expect(parsed.pr).toBe("https://github.com/mdless/mdless/pull/12");
    expect(parseTask(updatePlanTitle(raw, "Theme switcher UI")).title).toBe("Theme switcher UI");
    expect(sanitizePlanTitle("- Permitir scroll na view do plano")).toBe("Permitir scroll na view do plano");
    expect(sanitizePlanTitle("**Título:** `Adicionar modo escuro.`")).toBe("Adicionar modo escuro");
    expect(sanitizePlanTitle("**Mostrar evidência no PR.** Testes passando")).toBe("Mostrar evidência no PR. Testes passando");
    expect(sanitizePlanTitle("Aqui está o título:\n1. Corrigir scroll do plano")).toBe("Corrigir scroll do plano");
    // Word-boundary truncation: never chops mid-word.
    expect(sanitizePlanTitle("Um título muito longo que passa bastante do limite definido para testar o corte", 40)).toBe(
      "Um título muito longo que passa",
    );
    const flipped = togglePlanStep(raw, 0);
    expect(flipped).toContain("- [x] First");
    expect(flipped).toContain("- [x] Second");
    expect(togglePlanStep(flipped, 1)).toContain("- [ ] Second");
  });

  test("merges generated markdown plans while preserving front matter and pasted images", () => {
    const existing = [
      "---",
      "status: backlog",
      "source: manual",
      "created: 2026-11-30",
      "---",
      "",
      "# permitir escolher o tema, dark ou light",
      "",
      "![shot](assets/theme-1.png)",
      "",
      "## Phase 1",
      "",
      "- [ ] ",
    ].join("\n");

    const generated = [
      "```markdown",
      "# Theme selector (dark and light)",
      "",
      "Add a dark/light preference to the desktop app.",
      "",
      "## Phase 1 · Tokens",
      "- [ ] Add dark theme CSS variables",
      "- [ ] Persist user choice",
      "```",
    ].join("\n");

    const merged = mergeGeneratedPlan(existing, generated);
    expect(merged).toContain("status: plan");
    expect(merged).toContain("created: 2026-11-30");
    expect(merged).toContain("# Theme selector (dark and light)");
    expect(merged).toContain("![shot](assets/theme-1.png)");
    expect(merged).not.toContain("```markdown");
    expect(extractPlanImages(merged)).toEqual([{ alt: "shot", path: "assets/theme-1.png" }]);
  });

  test("returns nothing when the mdless home does not exist", async () => {
    expect(await listTasks(join(dir, "missing"))).toEqual([]);
  });
});

describe("evidence", () => {
  test("findChrome picks the first existing path, MDLESS_CHROME first", () => {
    const exists = (path: string) => path === "/b" || path === "/custom";
    expect(findChrome(["/a", "/b"], exists, {})).toBe("/b");
    expect(findChrome(["/a", "/b"], exists, { MDLESS_CHROME: "/custom" })).toBe("/custom");
    expect(findChrome(["/a"], () => false, {})).toBeNull();
  });

  test("renderHtmlToPng gives a clear error without Chrome", async () => {
    const html = join(dir, "x.html");
    await writeFile(html, "<p>hi</p>");
    const saved = process.env.MDLESS_CHROME;
    delete process.env.MDLESS_CHROME;
    try {
      await expect(renderHtmlToPng(html, join(dir, "x.png"), { searchPaths: [] })).rejects.toThrow(/Chrome or Chromium not found/);
    } finally {
      if (saved !== undefined) process.env.MDLESS_CHROME = saved;
    }
  });

  test("builds and parses evidence URLs from SSH and HTTPS remotes", () => {
    for (const remote of ["git@github.com:acme/app.git", "https://github.com/acme/app"]) {
      const url = evidenceUrl(githubSlug(remote)!, "mdless/my task", "after.png");
      expect(url).toBe("https://github.com/acme/app/raw/mdless-evidence/mdless/my%20task/after.png");
      expect(parseEvidenceUrl(url)).toEqual({ slug: "acme/app", path: "mdless/my task/after.png" });
    }
    expect(parseEvidenceUrl("https://github.com/acme/app/raw/main/x.png")).toBeNull();
    expect(parseEvidenceUrl("https://github.com/acme/app/raw/mdless-evidence/../x.png")).toBeNull();
  });

  test("inlineEvidenceImages swaps only evidence URLs", async () => {
    const md = "![a](https://github.com/acme/app/raw/mdless-evidence/b/a.png)\n![c](https://example.com/c.png)";
    const out = await inlineEvidenceImages(md, async (slug, path) => `data:${slug}:${path}`);
    expect(out).toBe("![a](data:acme/app:b/a.png)\n![c](https://example.com/c.png)");
  });

  test("publishEvidence commits to the orphan branch and pushes it", async () => {
    process.env.MDLESS_HOME = home;
    const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const bare = join(dir, "remote.git");
    const repo = join(dir, "repo");
    await mkdir(repo, { recursive: true });
    run(dir, "init", "--bare", "-q", bare);
    run(repo, "init", "-q", "-b", "main");
    run(repo, "config", "user.name", "Test");
    run(repo, "config", "user.email", "test@example.com");
    run(repo, "remote", "add", "origin", "git@github.com:acme/app.git");
    run(repo, "config", `url.${bare}.insteadOf`, "git@github.com:acme/app.git");
    await writeFile(join(repo, "README.md"), "hi\n");
    run(repo, "add", "-A");
    run(repo, "commit", "-q", "-m", "init");

    const png = join(dir, "after.png");
    await writeFile(png, "fake png");
    const urls = await publishEvidence(repo, "mdless/task-a", [png]);
    expect(urls).toEqual(["https://github.com/acme/app/raw/mdless-evidence/mdless/task-a/after.png"]);

    const other = join(dir, "flow.png");
    await writeFile(other, "fake png 2");
    await publishEvidence(repo, "mdless/task-b", [other]);

    const files = run(bare, "ls-tree", "-r", "--name-only", "mdless-evidence").split("\n");
    expect(files).toEqual(["mdless/task-a/after.png", "mdless/task-b/flow.png"]);
    // Orphan: no history shared with main, and the worktree is untouched.
    expect(run(bare, "rev-list", "--count", "mdless-evidence")).toBe("2");
    expect(run(repo, "status", "--porcelain")).toBe("");
    expect(run(repo, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    delete process.env.MDLESS_HOME;
  });
});

describe("settings", () => {
  const saved = process.env.MDLESS_HOME;
  beforeEach(() => {
    process.env.MDLESS_HOME = home;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.MDLESS_HOME;
    else process.env.MDLESS_HOME = saved;
  });

  test("defaults to the light theme", async () => {
    expect(await readSettings()).toEqual({ theme: "light" });
  });

  test("reads back what it wrote", async () => {
    await writeSettings({ theme: "dark" });
    expect(await readSettings()).toEqual({ theme: "dark" });
    expect(JSON.parse(await readFile(join(home, "settings.json"), "utf8"))).toEqual({ theme: "dark" });
  });

  test("falls back to defaults on a broken file", async () => {
    await mkdir(home, { recursive: true });
    await writeFile(settingsFile(), "{ not json");
    expect(await readSettings()).toEqual({ theme: "light" });
    await writeFile(settingsFile(), JSON.stringify({ theme: "purple" }));
    expect(await readSettings()).toEqual({ theme: "light" });
  });
});

describe("claudeCommand", () => {
  test("runs claude from the PATH by default", () => {
    expect(claudeCommand({})).toBe("claude");
    expect(claudeCommand({ MDLESS_CLAUDE: "" })).toBe("claude");
  });

  test("uses MDLESS_CLAUDE when set", () => {
    expect(claudeCommand({ MDLESS_CLAUDE: "/tmp/fake-claude" })).toBe("/tmp/fake-claude");
  });
});

const execFileAsync = promisify(execFile);

async function gitCmd(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  return stdout.trim();
}

describe("syncLocalDefaultBranch", () => {
  async function setupRemoteAndClone() {
    const bare = join(dir, "origin.git");
    const repo = join(dir, "local");
    const other = join(dir, "other");
    await mkdir(bare, { recursive: true });
    await gitCmd(bare, ["init", "--bare", "--initial-branch=main"]);
    await gitCmd(dir, ["clone", bare, repo]);
    await gitCmd(repo, ["config", "user.name", "Test"]);
    await gitCmd(repo, ["config", "user.email", "test@example.com"]);
    await writeFile(join(repo, "README.md"), "hello\n");
    await gitCmd(repo, ["add", "README.md"]);
    await gitCmd(repo, ["commit", "-m", "initial"]);
    await gitCmd(repo, ["push", "-u", "origin", "main"]);
    await gitCmd(bare, ["symbolic-ref", "HEAD", "refs/heads/main"]);
    await gitCmd(repo, ["remote", "set-head", "origin", "main"]);
    await gitCmd(dir, ["clone", bare, other]);
    await gitCmd(other, ["config", "user.name", "Test"]);
    await gitCmd(other, ["config", "user.email", "test@example.com"]);
    return { bare, repo, other };
  }

  test("fast-forwards local main and removes the merged worktree", async () => {
    const { repo, other } = await setupRemoteAndClone();
    const wt = join(dir, "wt-feature");
    await gitCmd(repo, ["worktree", "add", "-b", "mdless/feature", wt, "origin/main"]);

    // Simulate a PR merged into origin/main from another checkout.
    await writeFile(join(other, "merged.txt"), "from pr\n");
    await gitCmd(other, ["add", "merged.txt"]);
    await gitCmd(other, ["commit", "-m", "feat: merged PR"]);
    await gitCmd(other, ["push", "origin", "main"]);

    const res = await syncLocalDefaultBranch(repo, { worktreePath: wt, mergedBranch: "mdless/feature" });
    expect(res).toEqual({ branch: "main", outcome: "updated", worktreeRemoved: true });
    expect(await readFile(join(repo, "merged.txt"), "utf8")).toBe("from pr\n");
    await expect(access(wt)).rejects.toThrow();
    const branches = await gitCmd(repo, ["branch"]);
    expect(branches).not.toContain("mdless/feature");
  });

  test("preserves task worktree when dirty, unpushed, or on a different branch", async () => {
    const { repo, other } = await setupRemoteAndClone();
    const wt = join(dir, "wt-dirty");
    await gitCmd(repo, ["worktree", "add", "-b", "mdless/dirty-task", wt, "origin/main"]);
    await gitCmd(wt, ["push", "-u", "origin", "mdless/dirty-task"]);

    // Advance origin/main remotely.
    await writeFile(join(other, "remote.txt"), "ok\n");
    await gitCmd(other, ["add", "remote.txt"]);
    await gitCmd(other, ["commit", "-m", "remote"]);
    await gitCmd(other, ["push", "origin", "main"]);

    // 1) Branch mismatch: worktree is preserved.
    const mismatch = await syncLocalDefaultBranch(repo, { worktreePath: wt, mergedBranch: "mdless/other-branch" });
    expect(mismatch.worktreeRemoved).toBe(false);
    expect(mismatch.worktreeSkipReason).toBe("branch-mismatch");
    await access(wt);

    // 2) Dirty worktree: uncommitted edit is preserved.
    await writeFile(join(wt, "wip.txt"), "uncommitted\n");
    const dirty = await syncLocalDefaultBranch(repo, { worktreePath: wt, mergedBranch: "mdless/dirty-task" });
    expect(dirty.worktreeRemoved).toBe(false);
    expect(dirty.worktreeSkipReason).toBe("dirty");
    expect(await readFile(join(wt, "wip.txt"), "utf8")).toBe("uncommitted\n");

    // 3) Unpushed commit even AFTER remote branch was deleted by PR merge: preserved when HEAD !== mergedHeadSha.
    const mergedSha = await gitCmd(wt, ["rev-parse", "HEAD"]);
    await gitCmd(wt, ["push", "origin", "--delete", "mdless/dirty-task"]);
    await gitCmd(wt, ["add", "wip.txt"]);
    await gitCmd(wt, ["commit", "-m", "local unpushed work"]);
    const unpushed = await syncLocalDefaultBranch(repo, {
      worktreePath: wt,
      mergedBranch: "mdless/dirty-task",
      mergedHeadSha: mergedSha,
    });
    expect(unpushed.worktreeRemoved).toBe(false);
    expect(unpushed.worktreeSkipReason).toBe("unpushed");
    await access(wt);

    // 4) Once mergedHeadSha matches the local tip, cleanup removes the worktree and branch cleanly.
    const latestSha = await gitCmd(wt, ["rev-parse", "HEAD"]);
    const cleaned = await syncLocalDefaultBranch(repo, {
      worktreePath: wt,
      mergedBranch: "mdless/dirty-task",
      mergedHeadSha: latestSha,
    });
    expect(cleaned.worktreeRemoved).toBe(true);
    await expect(access(wt)).rejects.toThrow();
  });

  test("rebases cleanly when local main has unpushed commits", async () => {
    const { repo, other } = await setupRemoteAndClone();
    await writeFile(join(repo, "local-only.txt"), "local\n");
    await gitCmd(repo, ["add", "local-only.txt"]);
    await gitCmd(repo, ["commit", "-m", "local commit"]);

    await writeFile(join(other, "remote-only.txt"), "remote\n");
    await gitCmd(other, ["add", "remote-only.txt"]);
    await gitCmd(other, ["commit", "-m", "remote merge"]);
    await gitCmd(other, ["push", "origin", "main"]);

    const res = await syncLocalDefaultBranch(repo);
    expect(res.outcome).toBe("rebased");
    expect(await readFile(join(repo, "local-only.txt"), "utf8")).toBe("local\n");
    expect(await readFile(join(repo, "remote-only.txt"), "utf8")).toBe("remote\n");
  });

  test("aborts cleanly on conflict and skips dirty working trees", async () => {
    const { repo, other } = await setupRemoteAndClone();

    // Dirty working tree should not be touched.
    await writeFile(join(repo, "README.md"), "uncommitted\n");
    const dirtyRes = await syncLocalDefaultBranch(repo);
    expect(dirtyRes.outcome).toBe("dirty");
    expect(await readFile(join(repo, "README.md"), "utf8")).toBe("uncommitted\n");

    // Commit conflicting change on both sides.
    await gitCmd(repo, ["add", "README.md"]);
    await gitCmd(repo, ["commit", "-m", "local conflict"]);
    await writeFile(join(other, "README.md"), "remote conflict\n");
    await gitCmd(other, ["add", "README.md"]);
    await gitCmd(other, ["commit", "-m", "remote conflict"]);
    await gitCmd(other, ["push", "origin", "main"]);

    const conflictRes = await syncLocalDefaultBranch(repo);
    expect(conflictRes.outcome).toBe("conflict");
    // Repo must not be left mid-rebase.
    expect(await gitCmd(repo, ["status", "--porcelain"])).toBe("");
    expect(await readFile(join(repo, "README.md"), "utf8")).toBe("uncommitted\n");
  });

  test("updates local main ref when checked out on another branch", async () => {
    const { repo, other } = await setupRemoteAndClone();
    await gitCmd(repo, ["checkout", "-b", "feature/wip"]);

    await writeFile(join(other, "remote.txt"), "remote\n");
    await gitCmd(other, ["add", "remote.txt"]);
    await gitCmd(other, ["commit", "-m", "remote update"]);
    await gitCmd(other, ["push", "origin", "main"]);
    const remoteSha = await gitCmd(other, ["rev-parse", "HEAD"]);

    const res = await syncLocalDefaultBranch(repo);
    expect(res.outcome).toBe("updated");
    expect(await gitCmd(repo, ["symbolic-ref", "--short", "HEAD"])).toBe("feature/wip");
    expect(await gitCmd(repo, ["rev-parse", "main"])).toBe(remoteSha);
  });
});

describe("sources", () => {
  test("resolves default sources (github on for GitHub repos) and builds Claude sync prompt", async () => {
    const repo = join(dir, "code", "shop");
    await makeRepo(repo, "git@github.com:acme/shop.git");
    const project = await addProject(repo, home);
    expect(resolveProjectSources(project)).toEqual(["github"]);

    const updated = await updateProjectSources(project.slug, ["github", "sentry", "linear"], home);
    expect(resolveProjectSources(updated)).toEqual(["github", "sentry", "linear"]);

    const prompt = buildSourcesSyncPrompt(updated, ["github", "sentry"], ["github:acme/shop#1"]);
    expect(prompt).toContain("acme/shop");
    expect(prompt).toContain("**github**");
    expect(prompt).toContain("**sentry**");
    expect(prompt).not.toContain("**linear**");
    expect(prompt).toContain("github:acme/shop#1");
  });

  test("parses structured_output and JSON-in-result envelopes from Claude CLI", () => {
    const fromStructured = parseClaudeSyncOutput(
      JSON.stringify({
        type: "result",
        structured_output: {
          items: [
            {
              source: "sentry",
              sourceId: "sentry:99901",
              sourceUrl: "https://acme.sentry.io/issues/99901/",
              title: "Fix null crash on checkout",
              body: "TypeError in checkout flow.",
            },
          ],
          errors: [],
        },
      }),
    );
    expect(fromStructured.items.length).toBe(1);
    expect(fromStructured.items[0].sourceId).toBe("sentry:99901");

    const fromResult = parseClaudeSyncOutput(
      JSON.stringify({
        type: "result",
        result: '```json\n{"items":[],"errors":[{"source":"linear","message":"No Linear MCP connected"}]}\n```',
      }),
    );
    expect(fromResult.items).toEqual([]);
    expect(fromResult.errors).toEqual([{ source: "linear", message: "No Linear MCP connected" }]);
  });

  test("imports items returned by Claude sync into Backlog, deduplicates, and skips dismissed items", async () => {
    const repo = join(dir, "code", "shop");
    await makeRepo(repo, "git@github.com:acme/shop.git");
    let project = await addProject(repo, home);
    project = await updateProjectSources(project.slug, ["github", "sentry"], home);

    const mockItems = [
      {
        source: "github" as const,
        sourceId: "github:acme/shop#42",
        sourceUrl: "https://github.com/acme/shop/issues/42",
        title: "Fix checkout button alignment",
        body: "Imported from GitHub issue [#42](https://github.com/acme/shop/issues/42).\n\nButton shifts on mobile.",
      },
      {
        source: "sentry" as const,
        sourceId: "sentry:99901",
        sourceUrl: "https://acme.sentry.io/issues/99901/",
        title: "Fix TypeError on checkout page",
        body: "Imported from [Sentry](https://acme.sentry.io/issues/99901/).",
      },
    ];

    let capturedSeen: string[] = [];
    const first = await syncProjectSources(project, {
      home,
      runSync: async (_proj, _sources, seenIds) => {
        capturedSeen = seenIds;
        return { items: mockItems, staleSourceIds: [], errors: [] };
      },
    });
    expect(capturedSeen).toEqual([]);
    expect(first.errors).toEqual([]);
    expect(first.imported.length).toBe(2);
    expect(first.removed.length).toBe(0);
    expect(first.skipped).toBe(0);

    const tasks = await listTasks(home);
    expect(tasks.length).toBe(2);
    const ghTask = tasks.find((p) => p.source === "github");
    const sentryTask = tasks.find((p) => p.source === "sentry");
    expect(ghTask).toMatchObject({
      status: "backlog",
      source: "github",
      sourceId: "github:acme/shop#42",
      sourceUrl: "https://github.com/acme/shop/issues/42",
    });

    // Planning an imported task preserves sourceId & sourceUrl so it's never re-imported.
    const plannedRaw = mergeGeneratedPlan(await readFile(ghTask!.file, "utf8"), "# Fix checkout button on mobile\n\n## Phase 1\n- [ ] Adjust padding");
    await writeFile(ghTask!.file, plannedRaw);
    expect(parseTask(plannedRaw)).toMatchObject({
      status: "plan",
      source: "github",
      sourceId: "github:acme/shop#42",
      sourceUrl: "https://github.com/acme/shop/issues/42",
    });

    // Second sync passes existing sourceIds to Claude AND deduplicates defensively.
    const second = await syncProjectSources(project, {
      home,
      runSync: async (_proj, _sources, seenIds) => {
        capturedSeen = seenIds;
        return { items: mockItems, staleSourceIds: [], errors: [] };
      },
    });
    expect(capturedSeen.sort()).toEqual(["github:acme/shop#42", "sentry:99901"]);
    expect(second.imported.length).toBe(0);
    expect(second.skipped).toBe(2);

    // Deleting an imported item + dismissing its sourceId prevents re-import.
    await deleteTask(sentryTask!.file, home);
    await dismissProjectSource(project.slug, sentryTask!.sourceId!, home);
    const refreshed = (await listProjects(home)).find((p) => p.slug === project.slug)!;
    const third = await syncProjectSources(refreshed, {
      home,
      runSync: async () => ({ items: mockItems, staleSourceIds: [], errors: [] }),
    });
    expect(third.imported.length).toBe(0);
    expect(third.skipped).toBe(2);
  });

  test("removes stale Backlog tickets safely while protecting planned tasks and failed sources", async () => {
    const repo = join(dir, "code", "shop-reconcile");
    await makeRepo(repo, "git@github.com:acme/shop.git");
    let project = await addProject(repo, home);
    project = await updateProjectSources(project.slug, ["github", "sentry"], home);

    await syncProjectSources(project, {
      home,
      runSync: async () => ({
        items: [
          {
            source: "github",
            sourceId: "github:acme/shop#10",
            title: "Close stale backlog issue",
            body: "Still in backlog",
          },
          {
            source: "github",
            sourceId: "github:acme/shop#11",
            title: "Protect already planned issue",
            body: "Will move to plan",
          },
          {
            source: "sentry",
            sourceId: "sentry:555",
            title: "Protect when sentry errors",
            body: "Sentry item",
          },
        ],
        staleSourceIds: [],
        errors: [],
      }),
    });

    const tasks = await listTasks(home);
    const planned = tasks.find((p) => p.sourceId === "github:acme/shop#11")!;
    await writeFile(planned.file, updateTaskStatus(await readFile(planned.file, "utf8"), "plan"));

    // Next sync reports all 3 as stale, but sentry had an error and #11 is already in Task.
    const reconciled = await syncProjectSources(project, {
      home,
      runSync: async (_proj, _sources, _seen, backlogIds) => {
        expect(backlogIds.sort()).toEqual(["github:acme/shop#10", "sentry:555"]);
        return {
          items: [],
          staleSourceIds: ["github:acme/shop#10", "github:acme/shop#11", "sentry:555"],
          errors: [{ source: "sentry", message: "Sentry unreachable" }],
        };
      },
    });

    expect(reconciled.removed.length).toBe(1);
    const remainingIds = (await listTasks(home)).map((p) => p.sourceId).sort();
    expect(remainingIds).toEqual(["github:acme/shop#11", "sentry:555"]);
  });

  test("revalidates Backlog status before deleting a stale item moved during sync", async () => {
    const repo = join(dir, "code", "shop-race");
    await makeRepo(repo, "git@github.com:acme/shop.git");
    let project = await addProject(repo, home);
    project = await updateProjectSources(project.slug, ["github"], home);

    await syncProjectSources(project, {
      home,
      runSync: async () => ({
        items: [
          {
            source: "github",
            sourceId: "github:acme/shop#77",
            title: "Move me during sync",
            body: "Initially backlog",
          },
          {
            source: "github",
            sourceId: "github:acme/shop#78",
            title: "Actively planning during sync",
            body: "Protected by canRemove",
          },
        ],
        staleSourceIds: [],
        errors: [],
      }),
    });

    const tasks = await listTasks(home);
    const moved = tasks.find((p) => p.sourceId === "github:acme/shop#77")!;
    const active = tasks.find((p) => p.sourceId === "github:acme/shop#78")!;

    const res = await syncProjectSources(project, {
      home,
      canRemove: (file) => file !== active.file,
      runSync: async () => {
        // Simulate user clicking Task while Claude was fetching remote issues.
        await writeFile(moved.file, updateTaskStatus(await readFile(moved.file, "utf8"), "plan"));
        return {
          items: [],
          staleSourceIds: ["github:acme/shop#77", "github:acme/shop#78"],
          errors: [],
        };
      },
    });

    expect(res.removed).toEqual([]);
    const afterIds = (await listTasks(home)).map((p) => p.sourceId).sort();
    expect(afterIds).toEqual(["github:acme/shop#77", "github:acme/shop#78"]);
  });

  test("skips Claude completely when all sources are toggled off", async () => {
    const repo = join(dir, "code", "quiet");
    await makeRepo(repo, "git@github.com:acme/quiet.git");
    const project = await addProject(repo, home);
    const updated = await updateProjectSources(project.slug, [], home);

    let called = false;
    const res = await syncProjectSources(updated, {
      home,
      runSync: async () => {
        called = true;
        return { items: [], staleSourceIds: [], errors: [] };
      },
    });
    expect(called).toBe(false);
    expect(res).toEqual({ imported: [], removed: [], skipped: 0, errors: [] });
  });
});
