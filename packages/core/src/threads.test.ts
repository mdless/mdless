import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteTask } from "./tasks.ts";
import { deleteThreads, isThreadId, latestThread, listThreads, saveThread, taskThreadsDir } from "./threads.ts";

let dir: string;
let home: string;
let taskFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mdless-threads-"));
  home = join(dir, "mdless-home");
  taskFile = join(home, "projects", "shop", "tasks", "fix-login.md");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("threads", () => {
  test("live in threads/<project>/<task>/", () => {
    expect(taskThreadsDir(taskFile, home)).toBe(join(home, "threads", "shop", "fix-login"));
  });

  test("a task with no threads has none", async () => {
    expect(await listThreads(taskFile, home)).toEqual([]);
    expect(await latestThread(taskFile, { home })).toBeNull();
  });

  test("saves a thread as one JSON file and reads it back", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const thread = await saveThread(taskFile, { id: "abc-123", agent: "claude", cwd: "/code/shop" }, { home, now });
    expect(thread).toEqual({
      id: "abc-123",
      agent: "claude",
      kind: "plan",
      cwd: "/code/shop",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    const file = join(home, "threads", "shop", "fix-login", "abc-123.json");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(thread);
    expect(await listThreads(taskFile, home)).toEqual([thread]);
  });

  test("updating keeps createdAt", async () => {
    const first = new Date("2026-11-30T10:00:00.000Z");
    const later = new Date("2026-11-30T11:00:00.000Z");
    await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home, now: first });
    const thread = await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home, now: later });
    expect(thread.createdAt).toBe(first.toISOString());
    expect(thread.updatedAt).toBe(later.toISOString());
  });

  test("the latest thread is the most recently used", async () => {
    await saveThread(taskFile, { id: "old", agent: "claude", cwd: "/a" }, { home, now: new Date("2026-01-01") });
    await saveThread(taskFile, { id: "new", agent: "claude", cwd: "/a" }, { home, now: new Date("2026-02-01") });
    expect((await latestThread(taskFile, { home }))?.id).toBe("new");
    expect((await listThreads(taskFile, home)).map((t) => t.id)).toEqual(["new", "old"]);
  });

  test("the latest thread of a kind skips the others", async () => {
    await saveThread(taskFile, { id: "plan", agent: "claude", cwd: "/a" }, { home, now: new Date("2026-01-01") });
    await saveThread(taskFile, { id: "build", agent: "claude", kind: "build", cwd: "/wt" }, { home, now: new Date("2026-02-01") });
    expect((await latestThread(taskFile, { home }))?.id).toBe("build");
    expect((await latestThread(taskFile, { kind: "plan", home }))?.id).toBe("plan");
    expect((await latestThread(taskFile, { kind: "build", home }))?.kind).toBe("build");
    expect(await latestThread(taskFile, { kind: "merge", home })).toBeNull();
  });

  test("a thread saved before kinds existed is a planning thread", async () => {
    const threadsDir = taskThreadsDir(taskFile, home);
    await mkdir(threadsDir, { recursive: true });
    await writeFile(join(threadsDir, "old.json"), JSON.stringify({ id: "old", agent: "claude", cwd: "/a" }));
    expect((await latestThread(taskFile, { kind: "plan", home }))?.id).toBe("old");
  });

  test("a new session id replaces the thread it continues", async () => {
    const first = new Date("2026-11-30T10:00:00.000Z");
    await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home, now: first });
    const thread = await saveThread(
      taskFile,
      { id: "s2", agent: "claude", cwd: "/a" },
      { home, previousId: "s1", now: new Date("2026-11-30T11:00:00.000Z") },
    );
    expect(thread.createdAt).toBe(first.toISOString());
    expect((await listThreads(taskFile, home)).map((t) => t.id)).toEqual(["s2"]);
  });

  test("skips broken files", async () => {
    const threadsDir = taskThreadsDir(taskFile, home);
    await mkdir(threadsDir, { recursive: true });
    await writeFile(join(threadsDir, "broken.json"), "{nope");
    await writeFile(join(threadsDir, "other.json"), JSON.stringify({ id: "other", agent: "codex", cwd: "/a" }));
    await saveThread(taskFile, { id: "ok", agent: "claude", cwd: "/a" }, { home });
    expect((await listThreads(taskFile, home)).map((t) => t.id)).toEqual(["ok"]);
  });

  test("refuses ids that are not plain session ids", async () => {
    expect(isThreadId("2f7c-9a")).toBe(true);
    expect(isThreadId("../escape")).toBe(false);
    expect(isThreadId("")).toBe(false);
    await expect(saveThread(taskFile, { id: "../x", agent: "claude", cwd: "/a" }, { home })).rejects.toThrow();
  });

  test("a task file named ...md never reaches the threads of other tasks", async () => {
    await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home });
    const odd = join(home, "projects", "shop", "tasks", "...md");
    expect(() => taskThreadsDir(odd, home)).toThrow();
    expect(await listThreads(odd, home)).toEqual([]);
    await deleteThreads(odd, home);
    expect((await listThreads(taskFile, home)).map((t) => t.id)).toEqual(["s1"]);
  });

  test("deleteThreads removes every thread of a task", async () => {
    await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home });
    await deleteThreads(taskFile, home);
    expect(await listThreads(taskFile, home)).toEqual([]);
  });
});

describe("deleteTask", () => {
  test("also removes the threads of the task", async () => {
    await mkdir(join(taskFile, ".."), { recursive: true });
    await writeFile(taskFile, "# Fix login\n");
    await saveThread(taskFile, { id: "s1", agent: "claude", cwd: "/a" }, { home });
    await deleteTask(taskFile, home);
    expect(await listThreads(taskFile, home)).toEqual([]);
  });
});
