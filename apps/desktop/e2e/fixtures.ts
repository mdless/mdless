import { test as base, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

const APP_DIR = resolve(__dirname, "..");
const FAKE_CLAUDE = join(__dirname, "fake-claude.sh");
// One screenshot per test, taken at its end, for the evidence of a PR.
// Git ignores .mdless-evidence/. global-setup.ts empties it before each run.
export const SCREENSHOTS_DIR = resolve(APP_DIR, "../../.mdless-evidence/e2e");

// One sandbox per test. The app sees `home` as the home folder and `mdless`
// as ~/.mdless, so a test never touches your real files.
export type Sandbox = {
  root: string;
  home: string;
  mdless: string;
  claudeLog: string;
  // Creates a git repository in the sandbox home and returns its path.
  repo: (name: string) => Promise<string>;
  // Adds a repository as a project, the way the app writes it.
  project: (name: string) => Promise<{ slug: string; path: string }>;
  // Writes a task file and returns its path.
  task: (project: string, slug: string, markdown: string) => Promise<string>;
  // The calls made to the fake claude, one line each.
  claudeCalls: () => Promise<string[]>;
};

type Fixtures = {
  sandbox: Sandbox;
  // Starts the app in the sandbox and returns its window. Calling it again
  // quits the running app first, like a restart.
  launch: () => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  sandbox: async ({}, use) => {
    // realpath: on macOS the temp folder is a symlink (/var -> /private/var).
    const root = await realpath(await mkdtemp(join(tmpdir(), "mdless-e2e-")));
    const home = join(root, "home");
    const mdless = join(root, "mdless");
    const claudeLog = join(root, "claude-calls.log");
    await mkdir(home, { recursive: true });

    const repo = async (name: string) => {
      const path = join(home, "code", name);
      await mkdir(path, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main", path]);
      return path;
    };

    await use({
      root,
      home,
      mdless,
      claudeLog,
      repo,
      project: async (name) => {
        const path = await repo(name);
        const dir = join(mdless, "projects", name);
        await mkdir(join(dir, "tasks"), { recursive: true });
        const data = { name, path, remote: null, github: null, addedAt: new Date().toISOString() };
        await writeFile(join(dir, "project.json"), JSON.stringify(data, null, 2) + "\n");
        return { slug: name, path };
      },
      task: async (project, slug, markdown) => {
        const file = join(mdless, "projects", project, "tasks", `${slug}.md`);
        await mkdir(join(file, ".."), { recursive: true });
        await writeFile(file, markdown);
        return file;
      },
      claudeCalls: async () => {
        const raw = await readFile(claudeLog, "utf8").catch(() => "");
        return raw.split("\n").filter(Boolean);
      },
    });

    await rm(root, { recursive: true, force: true });
  },

  launch: async ({ sandbox }, use, testInfo) => {
    let app: ElectronApplication | undefined;
    await use(async () => {
      if (app) await app.close();
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_RENDERER_URL;
      Object.assign(env, {
        HOME: sandbox.home,
        MDLESS_HOME: sandbox.mdless,
        MDLESS_CLAUDE: FAKE_CLAUDE,
        FAKE_CLAUDE_LOG: sandbox.claudeLog,
        // No window on screen and no Dock icon, so you can keep working.
        MDLESS_HEADLESS: "1",
      });
      assertSandboxed(env, sandbox.root);

      // Linux CI runners block the Chromium sandbox.
      const args = [join(APP_DIR, "out/main/index.js")];
      if (process.platform === "linux") args.push("--no-sandbox");

      // colorScheme null: no emulation, so the theme of the app decides.
      app = await electron.launch({ args, cwd: APP_DIR, env, colorScheme: null });
      const window = await app.firstWindow();
      await window.waitForLoadState("domcontentloaded");
      return window;
    });
    if (app) {
      const name = `${basename(testInfo.file, ".e2e.ts")}--${testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      await (await app.firstWindow()).screenshot({ path: join(SCREENSHOTS_DIR, name) }).catch(() => {});
      await app.close();
    }
  },
});

// Refuses to start the app unless it runs with the fake claude and a
// throwaway mdless home, so a test can never spend tokens or touch ~/.mdless.
function assertSandboxed(env: Record<string, string>, root: string) {
  const inside = (path: string | undefined) => !!path && !relative(root, path).startsWith("..");
  if (env.MDLESS_CLAUDE !== FAKE_CLAUDE) throw new Error("e2e: MDLESS_CLAUDE must point to the fake claude");
  if (!inside(env.MDLESS_HOME) || !inside(env.HOME)) throw new Error("e2e: HOME and MDLESS_HOME must be in the sandbox");
}

export { expect } from "@playwright/test";
