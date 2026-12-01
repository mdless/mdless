/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { MAX_RESULT_CHARS, describeToolInput, toolResultText, truncateText } from "./agent-log";

const CWD = "/work/shop";

describe("describeToolInput", () => {
  test("shows the Bash command", () => {
    expect(describeToolInput("Bash", { command: "bun run test", description: "Run tests" }, CWD)).toBe("bun run test");
  });

  test("shows file paths relative to the project", () => {
    expect(describeToolInput("Read", { file_path: "/work/shop/src/app.ts" }, CWD)).toBe("src/app.ts");
    expect(describeToolInput("Edit", { file_path: "/etc/hosts" }, CWD)).toBe("/etc/hosts");
  });

  test("shows the pattern and where it searches", () => {
    expect(describeToolInput("Grep", { pattern: "TODO", path: "/work/shop/src" }, CWD)).toBe("TODO in src");
    expect(describeToolInput("Glob", { pattern: "**/*.ts" }, CWD)).toBe("**/*.ts");
  });

  test("falls back to the first text argument of other tools", () => {
    expect(describeToolInput("mcp__linear__get_issue", { id: "ABC-1" }, CWD)).toBe("ABC-1");
    expect(describeToolInput("Unknown", {}, CWD)).toBe("");
    expect(describeToolInput("Unknown", undefined, CWD)).toBe("");
  });

  test("cuts long input", () => {
    const summary = describeToolInput("Bash", { command: "x".repeat(2000) }, CWD);
    expect(summary.length).toBeLessThan(700);
    expect(summary).toContain("more characters");
  });
});

describe("toolResultText", () => {
  test("reads strings and lists of parts", () => {
    expect(toolResultText("ok")).toBe("ok");
    expect(toolResultText([{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }])).toBe("a\n[image]\nb");
    expect(toolResultText(undefined)).toBe("");
  });
});

describe("truncateText", () => {
  test("keeps short text and says how much was cut", () => {
    expect(truncateText("short", MAX_RESULT_CHARS)).toBe("short");
    expect(truncateText("abcdef", 3)).toBe("abc\n… 3 more characters");
  });
});
