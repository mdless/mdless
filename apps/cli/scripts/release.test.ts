import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// @ts-expect-error: plain JavaScript plugin, no types
import { inNotes } from "./release-commits.mjs";

const SCRIPT = fileURLToPath(new URL("../../../scripts/check-pr-title.sh", import.meta.url));

function check(title: string) {
  const run = spawnSync("sh", [SCRIPT, title], { encoding: "utf8" });
  return { ok: run.status === 0, out: run.stdout + run.stderr };
}

describe("check-pr-title.sh", () => {
  test.each([
    ["feat(cli): x", "minor release"],
    ["fix(desktop): x", "patch release"],
    ["feat(cli,desktop): x", "minor release"],
    ["feat(core)!: x", "major release"],
    ["chore(ci): x", "no release"],
    ["docs(repo): x", "no release"],
  ])("accepts %s", (title, release) => {
    const { ok, out } = check(title);
    expect(ok).toBe(true);
    expect(out).toContain(release);
  });

  test.each([
    ["feat: x", "no scope"],
    ["feat(): x", "scope is empty"],
    ["feat(foo): x", 'unknown scope "foo"'],
    ["feat(cli,foo): x", 'unknown scope "foo"'],
    ["feat(cli,): x", "empty part"],
    ["Feat(cli): x", "does not follow conventional commits"],
    ["feat(cli, desktop): x", "does not follow conventional commits"],
    ["revert(cli): x", 'type "revert"'],
    ["wip(cli): x", 'unknown type "wip"'],
  ])("rejects %s", (title, reason) => {
    const { ok, out } = check(title);
    expect(ok).toBe(false);
    expect(out).toContain(reason);
    expect(out).toContain("Scopes: cli, desktop, core, ci, deps, repo");
  });
});

describe("inNotes", () => {
  test.each([
    ["feat(cli): x", true],
    ["fix(core): x", true],
    ["feat(cli,desktop): x", true],
    ["feat(desktop,core)!: x", true],
    ["feat: old commit without a scope", true],
    ["fix(desktop): x", false],
    ["chore(deps): x", false],
  ])("%s -> %p", (message, expected) => {
    expect(inNotes(message)).toBe(expected);
  });
});
