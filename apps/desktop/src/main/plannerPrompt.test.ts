import { describe, expect, test } from "bun:test";
import { buildPlannerPrompt } from "./plannerPrompt";

const base = { userPrompt: "Add dark mode", projectPath: "/repo", imageAbsPaths: [], isNoProject: false };

describe("buildPlannerPrompt", () => {
  test("asks for a product plan, not a technical one", () => {
    const prompt = buildPlannerPrompt(base);
    expect(prompt).toContain("point of view of the person who uses the product");
    expect(prompt).toContain("Never name files, folders, functions");
    expect(prompt).toContain("same language as the user's request");
    expect(prompt).not.toContain("real files");
  });

  test("still reads the project first", () => {
    expect(buildPlannerPrompt(base)).toContain("use Read, Glob, and Grep");
  });

  test("keeps the same rules outside a project", () => {
    const prompt = buildPlannerPrompt({ ...base, isNoProject: true });
    expect(prompt).toContain("not tied to a specific repository");
    expect(prompt).toContain("Never name files, folders, functions");
  });

  test("keeps the short title and lists the images", () => {
    const prompt = buildPlannerPrompt({ ...base, shortTitle: "Add dark mode", imageAbsPaths: ["/a.png"] });
    expect(prompt).toContain("`# Add dark mode`");
    expect(prompt).toContain("- /a.png");
  });
});
