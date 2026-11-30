import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures";

const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;

test("starts light and toggles dark mode", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  const window = await launch();
  const toggle = window.getByRole("button", { name: "Dark mode" });

  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await window.evaluate(prefersDark)).toBe(false);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => window.evaluate(prefersDark)).toBe(true);
  await expect.poll(async () => JSON.parse(await readFile(join(sandbox.mdless, "settings.json"), "utf8"))).toEqual({ theme: "dark" });

  await toggle.click();
  await expect.poll(() => window.evaluate(prefersDark)).toBe(false);
});

test("starts with the saved theme", async ({ sandbox, launch }) => {
  await sandbox.project("shop");
  await mkdir(sandbox.mdless, { recursive: true });
  await writeFile(join(sandbox.mdless, "settings.json"), JSON.stringify({ theme: "dark" }));
  const window = await launch();

  await expect(window.getByRole("button", { name: "Dark mode" })).toHaveAttribute("aria-pressed", "true");
  expect(await window.evaluate(prefersDark)).toBe(true);
});

// The logo is black ink: the dark theme turns it white, right after a switch.
for (const [theme, filter] of [["light", "none"], ["dark", "invert(1)"]] as const) {
  test(`shows the sidebar logo in the ${theme} theme`, async ({ sandbox, launch }) => {
    await sandbox.project("shop");
    const window = await launch();

    if (theme === "dark") await window.getByRole("button", { name: "Dark mode" }).click();
    await expect.poll(() => window.evaluate(prefersDark)).toBe(theme === "dark");
    const logo = window.locator(".ws-logo");
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((el) => getComputedStyle(el).filter)).toBe(filter);
    expect(await logo.evaluate((el) => getComputedStyle(el).mixBlendMode)).toBe("normal");
  });
}
