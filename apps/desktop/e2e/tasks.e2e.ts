import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures";

const LOGIN_PLAN = `---
status: plan
source: manual
---

# Fix the login page

## Phase 1 · Fix
- [x] Find the bug
- [ ] Fix it
`;

test("lists the tasks of every project and opens one", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  await sandbox.project("blog");
  await sandbox.task("shop", "fix-login", LOGIN_PLAN);
  await sandbox.task("blog", "new-post", "---\nstatus: backlog\n---\n\n# Write a new post\n");
  const window = await launch();

  const login = window.locator(".row", { hasText: "Fix the login page" });
  await expect(login).toContainText("shop");
  await expect(login).toContainText("1/2");
  await expect(window.locator(".row", { hasText: "Write a new post" })).toContainText("blog");

  await window.locator(".side").getByRole("button", { name: "blog" }).click();
  await expect(window.locator(".row")).toHaveCount(1);
  await window.locator(".side").getByRole("button", { name: "All tasks" }).click();

  await login.click();
  await expect(window.getByRole("button", { name: "← Tasks" })).toBeVisible();
  await expect(window.locator(".crumb")).toContainText("Fix the login page");
  await expect(window.getByText("Fix it", { exact: true })).toBeVisible();
});

test("moves tasks from the old plans folder on startup", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const dir = join(sandbox.mdless, "projects", "shop");
  await mkdir(join(dir, "plans"), { recursive: true });
  await writeFile(join(dir, "plans", "fix-login.md"), LOGIN_PLAN);
  const window = await launch();

  await expect(window.locator(".row", { hasText: "Fix the login page" })).toContainText("1/2");
  expect(existsSync(join(dir, "plans"))).toBe(false);
  expect(existsSync(join(dir, "tasks", "fix-login.md"))).toBe(true);
});

test("creates a task and the agent writes its plan", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const window = await launch();

  await window.locator(".top").getByRole("button", { name: "+ New task" }).click();
  await window.getByPlaceholder(/Describe what should change/).fill("Let users switch to a dark theme");
  await window.getByRole("button", { name: /Create task/ }).click();

  const row = window.locator(".row", { hasText: "Add dark mode" });
  await expect(row).toContainText("0/3");
  await expect(row).toContainText("2 phases");

  const tasks = join(sandbox.mdless, "projects", "shop", "tasks");
  const [file] = await readdir(tasks);
  const task = await readFile(join(tasks, file), "utf8");
  expect(task).toContain("status: plan");
  expect(task).toContain("# Add dark mode");
  expect(task).toContain("## Phase 1 · Theme");

  // Two calls to the fake claude: the quick title, then the plan.
  const calls = await sandbox.claudeCalls();
  expect(calls).toHaveLength(2);
  expect(calls[0]).toContain("--model haiku");
  expect(calls[1]).toContain("--output-format stream-json");
});

test("shows edits made to a task file outside the app", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const file = await sandbox.task("shop", "fix-login", LOGIN_PLAN);
  const window = await launch();
  await expect(window.locator(".row", { hasText: "Fix the login page" })).toBeVisible();

  await writeFile(file, LOGIN_PLAN.replace("Fix the login page", "Fix the signup page").replace("- [ ] Fix it", "- [x] Fix it"));

  const row = window.locator(".row", { hasText: "Fix the signup page" });
  await expect(row).toContainText("2/2");
  await expect(window.locator(".row", { hasText: "Fix the login page" })).toHaveCount(0);
});

test("deletes a task from the list", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const file = await sandbox.task("shop", "fix-login", LOGIN_PLAN);
  const window = await launch();

  await window.locator(".row", { hasText: "Fix the login page" }).click({ button: "right" });
  await window.locator(".ctx-menu").getByRole("button", { name: "Delete task" }).click();
  await window.locator(".confirm-dialog").getByRole("button", { name: "Delete task" }).click();

  await expect(window.getByRole("heading", { name: "No tasks yet" })).toBeVisible();
  expect(existsSync(file)).toBe(false);
  expect(await sandbox.claudeCalls()).toHaveLength(0);
});

test("syncs sources via Sources dialog, regenerates title, and shows Merge on Review tasks", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  await sandbox.task(
    "shop",
    "ready-pr",
    "---\nstatus: review\nsource: manual\npr: https://github.com/acme/shop/pull/7\n---\n\n# Ship the checkout fix\n\n## Phase 1\n- [x] Done\n",
  );
  const window = await launch();

  // Review task shows Merge in list and inside the task page.
  const reviewRow = window.locator(".row", { hasText: "Ship the checkout fix" });
  await expect(reviewRow.getByRole("button", { name: "Merge" })).toBeVisible();
  await reviewRow.click();
  await expect(window.locator(".top").getByRole("button", { name: "Merge" })).toBeVisible();
  await expect(window.locator(".plan-cta").getByRole("button", { name: "Merge" })).toBeVisible();
  await window.getByRole("button", { name: "← Tasks" }).click();

  // Right-click menu has Regenerate title + Delete task (no Open task) and updates the title.
  await reviewRow.click({ button: "right" });
  await expect(window.locator(".ctx-menu").getByRole("button", { name: "Open task" })).toHaveCount(0);
  await window.locator(".ctx-menu").getByRole("button", { name: "Regenerate title" }).click();
  await expect(window.locator(".row", { hasText: "Add dark mode" })).toBeVisible();

  // Configure Sources on the project and sync a GitHub issue into Backlog with a Plan button.
  await window.locator(".side").getByRole("button", { name: "shop" }).click();
  await window.locator(".top").getByRole("button", { name: /Sources/ }).click();
  await window.locator(".sources-dialog").getByText("GitHub Issues").click();
  await window.locator(".sources-dialog").getByRole("button", { name: "Save & sync" }).click();

  const syncedRow = window.locator(".row", { hasText: "Fix checkout button on mobile" });
  await expect(syncedRow).toBeVisible();
  await expect(syncedRow.getByRole("button", { name: "GitHub #42" })).toBeVisible();
  await expect(syncedRow.getByRole("button", { name: "Plan" })).toBeVisible();
});
