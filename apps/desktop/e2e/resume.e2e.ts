import { existsSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { SCREENSHOTS_DIR, expect, test, type Sandbox } from "./fixtures";

const plan = (status: string, extra = "") => `---
status: ${status}
source: manual
---

# Fix the login page

${extra}

## Phase 1 · Fix
- [x] Find the bug
- [ ] Fix it
`;

// The build runs in its worktree. Made up front: the sandbox repository has no commit to branch from.
async function seedWorktree(sandbox: Sandbox): Promise<string> {
  const path = join(sandbox.mdless, "worktrees", "shop", "fix-login");
  await mkdir(path, { recursive: true });
  return path;
}

const threadsDir = (sandbox: Sandbox) => join(sandbox.mdless, "threads", "shop", "fix-login");

test("a build stopped by a restart resumes in the same session", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const file = await sandbox.task("shop", "fix-login", plan("plan", "SLOW_BUILD"));
  const worktree = await seedWorktree(sandbox);
  let window = await launch();

  // Launch: the build saves its session as soon as it starts.
  await window.locator(".row", { hasText: "Fix the login page" }).getByRole("button", { name: "Launch" }).click();
  const slowThread = join(threadsDir(sandbox), "slow.json");
  await expect.poll(() => existsSync(slowThread)).toBe(true);
  expect(JSON.parse(await readFile(slowThread, "utf8"))).toMatchObject({ id: "slow", kind: "build", cwd: worktree });
  expect(await readFile(file, "utf8")).toContain("status: build");

  // Restart the app in the middle of the build: it stops the agent and says so in the log.
  window = await launch();
  const log = await readFile(join(sandbox.mdless, "runs", "shop", "fix-login.jsonl"), "utf8");
  expect(log).toContain("Interrupted: the app was closed");

  // The task is still in Build, with no agent: the list and the task say it stopped.
  const row = window.locator(".row", { hasText: "Fix the login page" });
  await expect(row.locator(".pill-error")).toHaveText("Agent stopped");
  await window.screenshot({ path: join(SCREENSHOTS_DIR, "resume--stopped-list.png") });
  await row.click();
  await expect(window.getByRole("alert")).toContainText("The agent stopped.");
  await expect(window.getByText("Fix it", { exact: true })).toBeVisible();
  await window.screenshot({ path: join(SCREENSHOTS_DIR, "resume--stopped.png") });

  // Resume continues the same session in the worktree, and the task moves to Review.
  await window.getByRole("alert").getByRole("button", { name: "Resume" }).click();
  await expect.poll(async () => (await readFile(file, "utf8")).includes("status: review")).toBe(true);
  const calls = await sandbox.claudeCalls();
  expect(calls.at(-1)).toContain("--resume slow");
  expect(calls.at(-1)).toContain("Continue from where you stopped");
  await expect(window.getByRole("alert")).toHaveCount(0);

  // The new session id replaces the old one in the thread.
  expect(await readdir(threadsDir(sandbox))).toEqual(["e2e.json"]);
  expect(JSON.parse(await readFile(join(threadsDir(sandbox), "e2e.json"), "utf8"))).toMatchObject({
    kind: "build",
    cwd: worktree,
  });
});

test("a stopped build with no session starts over", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const file = await sandbox.task("shop", "fix-login", plan("build"));
  await seedWorktree(sandbox);
  const window = await launch();

  await window.locator(".row", { hasText: "Fix the login page" }).getByRole("button", { name: "Resume" }).click();
  await expect.poll(async () => (await readFile(file, "utf8")).includes("status: review")).toBe(true);
  const calls = await sandbox.claudeCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]).not.toContain("--resume");
  expect(calls[0]).toContain("Implementation plan");
  expect(JSON.parse(await readFile(join(threadsDir(sandbox), "e2e.json"), "utf8"))).toMatchObject({ kind: "build" });
});

test("a stopped build goes back to Plan", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const file = await sandbox.task("shop", "fix-login", plan("build"));
  const window = await launch();

  await window.locator(".row", { hasText: "Fix the login page" }).click();
  await window.getByRole("alert").getByRole("button", { name: "Back to Plan" }).click();

  await expect(window.getByRole("alert")).toHaveCount(0);
  await expect(window.locator(".top").getByRole("button", { name: "Launch" })).toBeVisible();
  expect(await readFile(file, "utf8")).toContain("status: plan");
  expect(await sandbox.claudeCalls()).toHaveLength(0);
});
