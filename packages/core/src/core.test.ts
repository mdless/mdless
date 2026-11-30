import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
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
import { githubSlug } from "./git.ts";
import {
  createPlan,
  deletePlan,
  extractPlanImages,
  listPlans,
  mergeGeneratedPlan,
  parsePlan,
  readPlanAsset,
  sanitizePlanTitle,
  togglePlanTask,
  updatePlanFrontMatter,
  updatePlanStatus,
  updatePlanTitle,
} from "./plans.ts";
import { addProject, listProjects, removeProject } from "./projects.ts";
import { readSettings, settingsFile, writeSettings } from "./settings.ts";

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

describe("parsePlan", () => {
  test("reads the title, status, phases and tasks", () => {
    const plan = parsePlan(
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
    expect(plan.title).toBe("Fix the rounding of share amounts");
    expect(plan.status).toBe("build");
    expect(plan.source).toBe("sentry");
    expect(plan.phases.map((phase) => phase.title)).toEqual(["Phase 1 · Data", "Phase 2 · UI"]);
    expect([plan.tasksDone, plan.tasksTotal]).toEqual([2, 3]);
  });

  test("falls back to the backlog and the file name", () => {
    const plan = parsePlan("- [ ] one task\n", "add-csv-export.md");
    expect(plan.title).toBe("add csv export");
    expect(plan.status).toBe("backlog");
    expect(plan.phases).toEqual([{ title: "Tasks", tasks: [{ text: "one task", done: false }] }]);
  });

  test("ignores an unknown status", () => {
    expect(parsePlan("---\nstatus: maybe\n---\n# A\n").status).toBe("backlog");
  });
});

describe("plans", () => {
  test("creates a plan and lists the plans of every project", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);

    const file = await createPlan(project.slug, "Add a CSV export", home);
    expect(file.endsWith(join("app", "plans", "add-a-csv-export.md"))).toBe(true);
    expect(await readFile(file, "utf8")).toContain("status: backlog");
    const second = await createPlan(project.slug, "Add a CSV export", home);
    expect(second.endsWith("add-a-csv-export-2.md")).toBe(true);

    const plans = await listPlans(home);
    expect(plans.length).toBe(2);
    expect(plans[0]).toMatchObject({ project: "app", title: "Add a CSV export", status: "backlog", source: "manual" });
  });

  test("deletes a plan and refuses paths outside the plans", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);
    const file = await createPlan(project.slug, "Remove me", home);
    const kept = await createPlan(project.slug, "Keep me", home);

    await deletePlan(file, home);
    const plans = await listPlans(home);
    expect(plans.map((p) => p.file)).toEqual([kept]);

    const outside = join(dir, "outside.md");
    await writeFile(outside, "# Outside\n");
    await expect(deletePlan(outside, home)).rejects.toThrow();
    await expect(deletePlan(join(home, "projects", "..", "x.md"), home)).rejects.toThrow();
    await expect(deletePlan(join(home, "projects", "app", "project.json"), home)).rejects.toThrow();
    expect(await readFile(outside, "utf8")).toContain("Outside");
  });

  test("saves pasted images in generic ~/.mdless/assets store with deduplication", async () => {
    const repo = join(dir, "code", "app");
    await makeRepo(repo);
    const project = await addProject(repo, home);

    const png = new Uint8Array([137, 80, 78, 71]);
    const jpg = new Uint8Array([255, 216, 255]);
    const file = await createPlan(project.slug, "Fix modal layout", {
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
    expect((await listPlans(home)).length).toBe(1);
  });

  test("updates status, front matter fields, and toggles task checkboxes in markdown", () => {
    const raw = "---\nstatus: backlog\nsource: manual\n---\n\n# Demo\n\n- [ ] First\n- [x] Second\n";
    expect(updatePlanStatus(raw, "build")).toContain("status: build");
    expect(updatePlanStatus("# No front matter\n", "plan")).toMatch(/^---\nstatus: plan\n---/);
    const withBuild = updatePlanFrontMatter(raw, {
      status: "build",
      branch: "mdless/demo",
      worktree: "/tmp/wt/demo",
      pr: "https://github.com/mdless/mdless/pull/12",
    });
    const parsed = parsePlan(withBuild);
    expect(parsed.status).toBe("build");
    expect(parsed.branch).toBe("mdless/demo");
    expect(parsed.worktree).toBe("/tmp/wt/demo");
    expect(parsed.pr).toBe("https://github.com/mdless/mdless/pull/12");
    expect(parsePlan(updatePlanTitle(raw, "Theme switcher UI")).title).toBe("Theme switcher UI");
    expect(sanitizePlanTitle("- Permitir scroll na view do plano")).toBe("Permitir scroll na view do plano");
    expect(sanitizePlanTitle("**Título:** `Adicionar modo escuro.`")).toBe("Adicionar modo escuro");
    expect(sanitizePlanTitle("Aqui está o título:\n1. Corrigir scroll do plano")).toBe("Corrigir scroll do plano");
    // Word-boundary truncation: never chops mid-word.
    expect(sanitizePlanTitle("Um título muito longo que passa bastante do limite definido para testar o corte", 40)).toBe(
      "Um título muito longo que passa",
    );
    const flipped = togglePlanTask(raw, 0);
    expect(flipped).toContain("- [x] First");
    expect(flipped).toContain("- [x] Second");
    expect(togglePlanTask(flipped, 1)).toContain("- [ ] Second");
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
    expect(await listPlans(join(dir, "missing"))).toEqual([]);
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

  test("defaults to the system theme", async () => {
    expect(await readSettings()).toEqual({ theme: "system" });
  });

  test("reads back what it wrote", async () => {
    await writeSettings({ theme: "dark" });
    expect(await readSettings()).toEqual({ theme: "dark" });
    expect(JSON.parse(await readFile(join(home, "settings.json"), "utf8"))).toEqual({ theme: "dark" });
  });

  test("falls back to defaults on a broken file", async () => {
    await mkdir(home, { recursive: true });
    await writeFile(settingsFile(), "{ not json");
    expect(await readSettings()).toEqual({ theme: "system" });
    await writeFile(settingsFile(), JSON.stringify({ theme: "purple" }));
    expect(await readSettings()).toEqual({ theme: "system" });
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
