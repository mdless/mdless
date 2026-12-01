import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures";

test("shows the agent's thread: its messages, tool calls and their output", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const window = await launch();

  await window.locator(".top").getByRole("button", { name: "+ New task" }).click();
  await window.getByPlaceholder(/Describe what should change/).fill("Let users switch to a dark theme");
  await window.getByRole("button", { name: /Create task/ }).click();
  const row = window.locator(".row", { hasText: "Add dark mode" });
  await expect(row).toContainText("0/3");
  await row.click();

  await window.getByRole("button", { name: /Agent activity/ }).click();
  const thread = window.locator(".activity-list");

  // The agent's message, in full and in Markdown.
  const message = thread.locator(".activity-row.kind-text").first();
  await expect(message.locator("strong")).toHaveText("the styles");
  await expect(message).toContainText("Check the settings");

  // A tool call shows its command; its output opens on click.
  const bash = thread.locator(".activity-row.kind-tool", { hasText: "Bash" });
  await expect(bash).toContainText("ls src");
  await expect(bash.locator(".thread-tool-output")).toHaveCount(0);
  await bash.getByRole("button").click();
  await expect(bash.locator(".thread-tool-output")).toContainText("styles.css");

  // A failed tool stands out, with its error open.
  const read = thread.locator(".activity-row.kind-tool", { hasText: "Read" });
  await expect(read).toHaveClass(/is-failed/);
  await expect(read).toContainText("src/theme.ts");
  await expect(read.locator(".thread-tool-failed")).toHaveText("failed");
  await expect(read.locator(".thread-tool-output")).toContainText("File does not exist.");

  // The final result, then the status of the run.
  await expect(thread.locator(".activity-row.kind-text").last()).toContainText("Phase 1 · Theme");
  await expect(thread.locator(".activity-row.kind-status").last()).toContainText("Plan ready");

  // For the screenshot: the tool calls in view.
  await bash.scrollIntoViewIfNeeded();
  await thread.evaluate((el) => el.closest(".scroll")?.scrollBy(0, 400));
});

test("still reads logs written before tool results were saved", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  await sandbox.task("shop", "fix-login", "---\nstatus: build\nsource: manual\n---\n\n# Fix the login page\n\n## Phase 1\n- [ ] Fix it\n");
  const at = Date.now();
  const log = [
    { at, kind: "status", text: "Starting the build…" },
    { at: at + 1, kind: "tool", text: "Exploring the project…" },
    { at: at + 2, kind: "text", text: "I found the bug in the form" },
    { at: at + 3, kind: "error", text: "claude exited with code 143" },
  ];
  await mkdir(join(sandbox.mdless, "runs", "shop"), { recursive: true });
  await writeFile(join(sandbox.mdless, "runs", "shop", "fix-login.jsonl"), log.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const window = await launch();

  await window.locator(".row", { hasText: "Fix the login page" }).click();
  await window.getByRole("button", { name: /Agent activity/ }).click();
  const thread = window.locator(".activity-list");
  await expect(thread.locator(".activity-row.kind-status")).toContainText("Starting the build…");
  await expect(thread.locator(".activity-row.kind-tool")).toContainText("Exploring the project…");
  await expect(thread.locator(".activity-row.kind-text")).toContainText("I found the bug in the form");
  await expect(thread.locator(".activity-row.kind-error")).toContainText("claude exited with code 143");
});
