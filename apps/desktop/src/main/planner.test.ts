/// <reference types="bun" />
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runPlanner, sendToRun } from "./planner";

// Runs the agents through the Agent SDK against the fake claude of the e2e
// tests, so no tokens are spent.
const FAKE_CLAUDE = resolve(import.meta.dir, "../../e2e/fake-claude.sh");
const saved = { ...process.env };
let root = "";
let log = "";

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "mdless-planner-")));
  log = join(root, "claude-calls.log");
  Object.assign(process.env, {
    MDLESS_HOME: join(root, "mdless"),
    MDLESS_CLAUDE: FAKE_CLAUDE,
    FAKE_CLAUDE_LOG: log,
    // The fake waits before it answers, so the test can send a message.
    FAKE_CLAUDE_DELAY_MS: "500",
  });
});

afterAll(async () => {
  for (const key of ["MDLESS_HOME", "MDLESS_CLAUDE", "FAKE_CLAUDE_LOG", "FAKE_CLAUDE_DELAY_MS"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(root, { recursive: true, force: true });
});

async function calls(): Promise<string[]> {
  const raw = await readFile(log, "utf8").catch(() => "");
  return raw.split("\n").filter((line) => line.includes("--input-format stream-json"));
}

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("sendToRun adds a message to the live session of a run", async () => {
  const project = join(root, "shop");
  await mkdir(project, { recursive: true });
  const taskFile = join(root, "mdless", "projects", "shop", "tasks", "dark-mode.md");
  await mkdir(join(taskFile, ".."), { recursive: true });
  await writeFile(taskFile, "---\nstatus: plan\n---\n\n# Add dark mode\n");

  expect(sendToRun(taskFile, "Nobody listens yet")).toBe(false);

  const run = runPlanner({ taskFile, projectPath: project, prompt: "Add dark mode" });
  await until(async () => (await calls()).length === 1);
  expect(sendToRun(taskFile, "Also follow the system setting")).toBe(true);
  await run;

  const stream = await calls();
  expect(stream).toHaveLength(2);
  expect(stream[0]).toContain("--tools=Read,Glob,Grep");
  expect(stream[0]).toContain("Add dark mode");
  expect(stream[1]).toContain("Also follow the system setting");
  // The run is over: nobody listens anymore.
  expect(sendToRun(taskFile, "Too late")).toBe(false);
  expect(await readFile(taskFile, "utf8")).toContain("## Phase 1 · Theme");
}, 20_000);
