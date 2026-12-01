import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCREENSHOTS_DIR, expect, test } from "./fixtures";

const LOGIN_PLAN = `---
status: plan
source: manual
---

# Fix the login page

## Phase 1 · Fix
- [x] Find the bug
- [ ] Fix it
`;

test("comments on a plan line and the agent revises it in the same session", async ({ sandbox, launch }) => {
  const { path: repo } = await sandbox.project("shop");
  const window = await launch();

  // The planner writes the plan and keeps its Claude session as the thread of the task.
  await window.locator(".top").getByRole("button", { name: "+ New task" }).click();
  await window.getByPlaceholder(/Describe what should change/).fill("Let users switch to a dark theme");
  await window.getByRole("button", { name: /Create task/ }).click();
  const row = window.locator(".row", { hasText: "Add dark mode" });
  await expect(row).toContainText("0/3");

  const tasks = join(sandbox.mdless, "projects", "shop", "tasks");
  const [file] = await readdir(tasks);
  const taskSlug = file.replace(/\.md$/, "");
  const threadFile = join(sandbox.mdless, "threads", "shop", taskSlug, "e2e.json");
  await expect.poll(() => existsSync(threadFile)).toBe(true);
  const thread = JSON.parse(await readFile(threadFile, "utf8"));
  expect(thread).toMatchObject({ id: "e2e", agent: "claude", kind: "plan", cwd: repo });

  // Hover a step, click +, write a comment and send it.
  await row.click();
  const line = window.locator(".plan-line", { hasText: "Add a dark palette" });
  await line.hover();
  await line.getByRole("button", { name: /Comment on line/ }).click();
  const dialog = window.getByRole("dialog", { name: "Comment on the plan" });
  await expect(dialog.locator(".comment-quote")).toHaveText("Add a dark palette");
  await dialog.getByRole("textbox").fill("Also follow the system setting");
  await window.screenshot({ path: join(SCREENSHOTS_DIR, "comments--dialog.png") });
  await dialog.getByRole("textbox").press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);

  // The agent revises the plan in the session that wrote it.
  await expect(window.getByText("Follow the system setting", { exact: true })).toBeVisible();
  await expect(window.locator(".plan-meta")).toContainText("0/4 steps");
  const calls = await sandbox.claudeCalls();
  expect(calls).toHaveLength(3);
  expect(calls[2]).toContain("--resume=e2e");
  expect(calls[2]).toContain("--tools=Read,Glob,Grep");
  expect(calls[2]).toMatch(/Comment on line \d+ of the plan/);
  expect(calls[2]).toContain("> - [ ] Add a dark palette");
  expect(calls[2]).toContain("Also follow the system setting");

  // The comment stays in the agent log, as history.
  await window.getByRole("button", { name: /Agent activity/ }).click();
  await expect(window.locator(".activity-row.kind-comment")).toContainText("Also follow the system setting");
});

test("a task with no thread starts a new session to revise the plan", async ({ sandbox, launch }) => {
  const { path: repo } = await sandbox.project("shop");
  await sandbox.task("shop", "fix-login", LOGIN_PLAN);
  await sandbox.task("shop", "later", "---\nstatus: backlog\n---\n\n# Write a new post\n");
  const window = await launch();

  // Backlog tasks have no plan to comment on yet.
  await window.locator(".row", { hasText: "Write a new post" }).click();
  await expect(window.locator(".plan-line-add")).toHaveCount(0);
  await window.getByRole("button", { name: "← Tasks" }).click();

  await window.locator(".row", { hasText: "Fix the login page" }).click();
  const line = window.locator(".plan-line", { hasText: "Fix it" });
  await line.hover();
  await line.getByRole("button", { name: /Comment on line/ }).click();
  const dialog = window.getByRole("dialog", { name: "Comment on the plan" });
  await dialog.getByRole("textbox").fill("Explain how to test it");
  await dialog.getByRole("button", { name: /Send/ }).click();

  await expect(window.getByText("Add a dark palette", { exact: true })).toBeVisible();
  const calls = await sandbox.claudeCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]).not.toContain("--resume");
  expect(calls[0]).toContain("Fix the login page");
  expect(calls[0]).toContain("Explain how to test it");

  // The new session becomes the thread of the task.
  const thread = JSON.parse(await readFile(join(sandbox.mdless, "threads", "shop", "fix-login", "e2e.json"), "utf8"));
  expect(thread).toMatchObject({ id: "e2e", agent: "claude", kind: "plan", cwd: repo });
});

test("a session Claude cannot find is replaced by a new one", async ({ sandbox, launch }) => {
  const { path: repo } = await sandbox.project("shop");
  await sandbox.task("shop", "fix-login", LOGIN_PLAN);
  const threads = join(sandbox.mdless, "threads", "shop", "fix-login");
  await mkdir(threads, { recursive: true });
  const old = {
    id: "missing",
    agent: "claude",
    kind: "plan",
    cwd: repo,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  await writeFile(join(threads, "missing.json"), JSON.stringify(old));
  const window = await launch();

  await window.locator(".row", { hasText: "Fix the login page" }).click();
  const line = window.locator(".plan-line", { hasText: "Fix it" });
  await line.hover();
  await line.getByRole("button", { name: /Comment on line/ }).click();
  await window.getByRole("dialog", { name: "Comment on the plan" }).getByRole("textbox").fill("Explain how to test it");
  await window.getByRole("dialog", { name: "Comment on the plan" }).getByRole("button", { name: /Send/ }).click();

  await expect(window.getByText("Add a dark palette", { exact: true })).toBeVisible();
  const calls = await sandbox.claudeCalls();
  expect(calls).toHaveLength(2);
  expect(calls[0]).toContain("--resume=missing");
  expect(calls[1]).not.toContain("--resume");

  // The new session replaces the lost one and keeps when the thread started.
  expect(await readdir(threads)).toEqual(["e2e.json"]);
  const thread = JSON.parse(await readFile(join(threads, "e2e.json"), "utf8"));
  expect(thread).toMatchObject({ id: "e2e", cwd: repo, createdAt: old.createdAt });
});
