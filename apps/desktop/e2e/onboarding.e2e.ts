import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures";

test("finds the repositories in the home folder and adds the picked one", async ({ sandbox, launch }) => {
  const shop = await sandbox.repo("shop");
  await sandbox.repo("blog");
  const window = await launch();

  await expect(window.getByRole("heading", { name: "Welcome to mdless" })).toBeVisible();
  await expect(window.locator(".ob-row")).toHaveCount(2);

  await window.locator(".ob-row", { hasText: "shop" }).click();
  await window.getByRole("button", { name: "Add 1 project" }).click();

  await expect(window.locator(".side").getByRole("button", { name: "shop" })).toBeVisible();
  await expect(window.getByRole("heading", { name: "No tasks yet" })).toBeVisible();
  const project = JSON.parse(await readFile(join(sandbox.mdless, "projects", "shop", "project.json"), "utf8"));
  expect(project).toMatchObject({ name: "shop", path: shop });
});
