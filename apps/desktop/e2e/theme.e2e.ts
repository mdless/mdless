import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures";

const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;

test("switches the theme and saves the choice", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const window = await launch();

  await window.getByRole("radio", { name: "Dark" }).click();
  await expect(window.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => window.evaluate(prefersDark)).toBe(true);
  await expect.poll(async () => JSON.parse(await readFile(join(sandbox.mdless, "settings.json"), "utf8"))).toEqual({ theme: "dark" });

  await window.getByRole("radio", { name: "Light" }).click();
  await expect.poll(() => window.evaluate(prefersDark)).toBe(false);
});

test("starts with the saved theme", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  await mkdir(sandbox.mdless, { recursive: true });
  await writeFile(join(sandbox.mdless, "settings.json"), JSON.stringify({ theme: "dark" }));
  const window = await launch();

  await expect(window.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  expect(await window.evaluate(prefersDark)).toBe(true);
});

// The logo is black ink: the dark theme turns it white, right after a switch.
for (const [theme, filter] of [["Light", "none"], ["Dark", "invert(1)"]] as const) {
  test(`shows the sidebar logo in the ${theme.toLowerCase()} theme`, async ({ sandbox, launch }) => {
    await sandbox.project("shop");
    const window = await launch();

    await window.getByRole("radio", { name: theme }).click();
    await expect.poll(() => window.evaluate(prefersDark)).toBe(theme === "Dark");
    const logo = window.locator(".ws-logo");
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((el) => getComputedStyle(el).filter)).toBe(filter);
    expect(await logo.evaluate((el) => getComputedStyle(el).mixBlendMode)).toBe("normal");
  });
}
