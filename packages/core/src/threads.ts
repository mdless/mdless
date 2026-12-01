import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { mdlessHome } from "./home.ts";

export type ThreadAgent = "claude";

// What the agent of a thread does: write the plan, build the task, or merge its PR.
export type ThreadKind = "plan" | "build" | "merge";

export function isThreadKind(kind: unknown): kind is ThreadKind {
  return kind === "plan" || kind === "build" || kind === "merge";
}

// One agent conversation about a task, eg the Claude session that wrote its
// plan. Resuming it gives the agent the context it had.
export type Thread = {
  // The session id of the agent, eg the Claude session id.
  id: string;
  agent: ThreadAgent;
  // Files written before threads had a kind are planning threads.
  kind: ThreadKind;
  // The folder the session ran in. `claude --resume` only finds a session
  // from the same folder.
  cwd: string;
  createdAt: string;
  updatedAt: string;
};

// `kind` defaults to "plan".
export type ThreadInput = { id: string; agent: ThreadAgent; kind?: ThreadKind; cwd: string };

export function threadsDir(home = mdlessHome()): string {
  return join(home, "threads");
}

// ~/.mdless/threads/<project>/<task>/, one JSON file per thread.
export function taskThreadsDir(taskFile: string, home = mdlessHome()): string {
  const projectSlug = basename(dirname(dirname(taskFile)));
  const taskSlug = basename(taskFile, ".md");
  // A file named "...md" would point at the threads folder of every project.
  for (const slug of [projectSlug, taskSlug]) {
    if (!slug || slug === "." || slug === "..") throw new Error(`No threads for ${taskFile}`);
  }
  return join(threadsDir(home), projectSlug, taskSlug);
}

// Session ids become file names, so only allow plain ids (Claude uses UUIDs).
export function isThreadId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

function threadFile(taskFile: string, id: string, home: string): string {
  if (!isThreadId(id)) throw new Error(`Invalid thread id: ${id}`);
  return join(taskThreadsDir(taskFile, home), `${id}.json`);
}

async function readThread(file: string): Promise<Thread | null> {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (!isThreadId(data?.id) || data.agent !== "claude" || typeof data.cwd !== "string") return null;
    const createdAt = typeof data.createdAt === "string" ? data.createdAt : new Date(0).toISOString();
    const updatedAt = typeof data.updatedAt === "string" ? data.updatedAt : createdAt;
    const kind: ThreadKind = isThreadKind(data.kind) ? data.kind : "plan";
    return { id: data.id, agent: data.agent, kind, cwd: data.cwd, createdAt, updatedAt };
  } catch {
    return null;
  }
}

// The threads of a task, the most recently used first.
export async function listThreads(taskFile: string, home = mdlessHome()): Promise<Thread[]> {
  let dir: string;
  let names: string[];
  try {
    dir = taskThreadsDir(taskFile, home);
    names = await readdir(dir);
  } catch {
    return [];
  }
  const threads: Thread[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const thread = await readThread(join(dir, name));
    if (thread) threads.push(thread);
  }
  return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// The most recently used thread of a task, of one kind if given.
export async function latestThread(
  taskFile: string,
  options: { kind?: ThreadKind; home?: string } = {},
): Promise<Thread | null> {
  const threads = await listThreads(taskFile, options.home ?? mdlessHome());
  return threads.find((t) => !options.kind || t.kind === options.kind) ?? null;
}

// Creates or updates a thread. Pass `previousId` when the agent continued an
// older thread under a new session id: the new one keeps its createdAt and
// replaces it.
export async function saveThread(
  taskFile: string,
  input: ThreadInput,
  options: { previousId?: string; home?: string; now?: Date } = {},
): Promise<Thread> {
  const home = options.home ?? mdlessHome();
  const now = (options.now ?? new Date()).toISOString();
  const file = threadFile(taskFile, input.id, home);
  const existing = await readThread(file);
  const previousFile =
    options.previousId && options.previousId !== input.id ? threadFile(taskFile, options.previousId, home) : null;
  const previous = previousFile ? await readThread(previousFile) : null;
  const thread: Thread = {
    id: input.id,
    agent: input.agent,
    kind: input.kind ?? "plan",
    cwd: input.cwd,
    createdAt: existing?.createdAt ?? previous?.createdAt ?? now,
    updatedAt: now,
  };
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(thread, null, 2) + "\n", "utf8");
  if (previousFile) await rm(previousFile, { force: true });
  return thread;
}

// Removes every thread of a task, eg when the task is deleted.
export async function deleteThreads(taskFile: string, home = mdlessHome()): Promise<void> {
  let dir: string;
  try {
    dir = taskThreadsDir(taskFile, home);
  } catch {
    return;
  }
  await rm(dir, { recursive: true, force: true });
}
