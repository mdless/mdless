import {
  NO_PROJECT_SLUG,
  addProject,
  isTheme,
  createTask,
  deleteTask,
  dismissProjectSource,
  findGitRepos,
  listTasks,
  listProjects,
  mdlessHome,
  migrateTasksFolders,
  noProject,
  parseFrontMatter,
  readAsset,
  readPlanAsset,
  readSettings,
  removeProject,
  saveAsset,
  syncAllProjectSources,
  updateProjectSources,
  writeSettings,
  type AssetInput,
  type SourceKind,
  type SyncSourcesResult,
  type Theme,
} from "@mdless/core";
import { BrowserWindow, app, ipcMain, nativeTheme, shell } from "electron";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import icon from "../../resources/icon.png?asset";
import {
  deleteAgentLog,
  getPlanningSnapshot,
  interruptAllRuns,
  onPlanningChange,
  readAgentLog,
  readPrDetails,
  regeneratePlanTitle,
  runBuilder,
  runMerger,
  runPlanner,
  runReviser,
  stopRun,
  type LineComment,
} from "./planner";

function assertInsideHome(file: string): string {
  const home = resolve(mdlessHome());
  const target = resolve(file);
  if (target !== home && !target.startsWith(home + sep)) throw new Error("Refused path outside mdless home");
  return target;
}

let window: BrowserWindow | null = null;
let theme: Theme = "light";

// Matches --canvas in styles.css, so the window does not flash before the page paints.
function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? "#18181b" : "#ffffff";
}
let watcher: FSWatcher | null = null;
let syncQueue: Promise<unknown> = Promise.resolve();
const taskLocks = new Map<string, Promise<unknown>>();

function withTaskLock<T>(taskFile: string, fn: () => Promise<T>): Promise<T> {
  const prev = taskLocks.get(taskFile) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  // Swallow rejection on the lock chain so cleanup never triggers an unhandledRejection;
  // callers still receive the rejection through `next`.
  const cleanup = next
    .then(
      () => {},
      () => {},
    )
    .finally(() => {
      if (taskLocks.get(taskFile) === cleanup) taskLocks.delete(taskFile);
    });
  taskLocks.set(taskFile, cleanup);
  return next;
}

function parseLineComment(input: unknown): LineComment {
  const value = (input ?? {}) as Record<string, unknown>;
  const lineNumber = value.lineNumber;
  const line = value.line;
  const comment = value.comment;
  if (typeof lineNumber !== "number" || !Number.isInteger(lineNumber) || lineNumber < 1) throw new Error("Invalid line number");
  if (typeof line !== "string" || line.length > 2000) throw new Error("Invalid line");
  if (typeof comment !== "string" || !comment.trim() || comment.length > 8000) throw new Error("Write a comment first");
  return { lineNumber, line, comment: comment.trim() };
}

function cliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const extra = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const current = (env.PATH ?? "").split(":").filter(Boolean);
  env.PATH = [...new Set([...extra, ...current])].join(":");
  return env;
}

// Serializes source syncs so concurrent requests for different projects or updated
// source settings run in order instead of returning another scope's in-flight result.
function runSourcesSync(projectSlug?: string): Promise<SyncSourcesResult> {
  const target = projectSlug && projectSlug !== NO_PROJECT_SLUG ? projectSlug : undefined;
  const run = syncQueue.then(() =>
    syncAllProjectSources({
      projectSlug: target,
      env: cliEnv(),
      withTaskLock,
      canRemove: (file) => !getPlanningSnapshot()[file],
    }),
  );
  syncQueue = run.catch(() => {});
  return run;
}

// Set by the e2e tests: the window stays hidden and never takes focus.
const headless = process.env.MDLESS_HEADLESS === "1";

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    title: "mdless",
    backgroundColor: windowBackground(),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    icon,
    show: !headless,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
      // A hidden window must keep painting, for screenshots.
      backgroundThrottling: !headless,
    },
  });
  window.on("closed", () => (window = null));

  if (process.env.ELECTRON_RENDERER_URL) window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else window.loadFile(join(__dirname, "../renderer/index.html"));
}

// Tells the window when a project or a task changes on disk, so the page
// stays in sync with edits made in an editor or by an agent.
async function watchHome() {
  const home = mdlessHome();
  await mkdir(home, { recursive: true });
  let timer: NodeJS.Timeout | undefined;
  watcher = watch(home, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => window?.webContents.send("mdless:changed"), 150);
  });
}

ipcMain.handle("mdless:home", () => mdlessHome());
ipcMain.handle("mdless:getTheme", () => theme);
ipcMain.handle("mdless:setTheme", async (_event, next: unknown) => {
  if (!isTheme(next)) throw new Error("Unknown theme");
  theme = next;
  nativeTheme.themeSource = next;
  window?.setBackgroundColor(windowBackground());
  await writeSettings({ theme: next });
});
ipcMain.handle("mdless:findRepos", () => findGitRepos());
ipcMain.handle("mdless:listProjects", () => listProjects());
ipcMain.handle("mdless:addProjects", async (_event, paths: string[]) => {
  const added = [];
  for (const path of paths) added.push(await addProject(path));
  return added;
});
ipcMain.handle("mdless:removeProject", (_event, slug: string) => removeProject(slug));
ipcMain.handle("mdless:updateProjectSources", (_event, slug: string, sources: SourceKind[]) =>
  updateProjectSources(slug, sources),
);
ipcMain.handle("mdless:syncSources", (_event, projectSlug?: string) => runSourcesSync(projectSlug));
async function resolveProjectPath(slug: string): Promise<{ path: string; isNoProject: boolean }> {
  if (slug === NO_PROJECT_SLUG) return { path: noProject().path, isNoProject: true };
  const projects = await listProjects();
  const found = projects.find((p) => p.slug === slug);
  return found ? { path: found.path, isNoProject: false } : { path: noProject().path, isNoProject: true };
}

ipcMain.handle("mdless:listTasks", () => listTasks());
ipcMain.handle("mdless:listPlanning", () => getPlanningSnapshot());
ipcMain.handle("mdless:createTask", async (_event, project: string, prompt: string, images?: AssetInput[]) => {
  const file = await createTask(project, prompt, { images, status: "plan", prompt });
  const target = await resolveProjectPath(project);
  void runPlanner({ taskFile: file, projectPath: target.path, prompt, isNoProject: target.isNoProject });
  return file;
});
ipcMain.handle("mdless:replan", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  await withTaskLock(safe, async () => {
    const raw = await readFile(safe, "utf8");
    const { body } = parseFrontMatter(raw);
    const projectSlug = basename(dirname(dirname(safe)));
    const target = await resolveProjectPath(projectSlug);
    // Reserve the run status synchronously before releasing the task lock so a
    // concurrent stale-ticket deletion cannot delete this file after the lock releases.
    void runPlanner({ taskFile: safe, projectPath: target.path, prompt: body.trim(), isNoProject: target.isNoProject });
  });
});
// Sends a comment on one line of a plan to the agent, which revises the plan.
ipcMain.handle("mdless:commentOnTask", async (_event, file: string, input: unknown) => {
  const taskFile = assertInsideHome(file);
  const comment = parseLineComment(input);
  const { data } = parseFrontMatter(await readFile(taskFile, "utf8"));
  if (data.status !== "plan") throw new Error("Only plans can take comments.");
  if (getPlanningSnapshot()[taskFile]?.status === "running") throw new Error("An agent is already working on this task.");
  const projectSlug = basename(dirname(dirname(taskFile)));
  const target = await resolveProjectPath(projectSlug);
  void runReviser({ taskFile, projectPath: target.path, isNoProject: target.isNoProject, comment }).catch(() => {});
});
ipcMain.handle("mdless:regenerateTitle", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  return regeneratePlanTitle(safe);
});
ipcMain.handle("mdless:launchBuild", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  const projectSlug = basename(dirname(dirname(safe)));
  const taskSlug = basename(safe, ".md");
  const target = await resolveProjectPath(projectSlug);
  void runBuilder({
    taskFile: safe,
    projectSlug,
    projectPath: target.path,
    taskSlug,
    isNoProject: target.isNoProject,
  });
});
// Deletes a task: stops its agent, records any external sourceId as dismissed
// so sync won't re-import it, then removes its log and its task file.
// The repository, the branch and the worktree stay as they are.
ipcMain.handle("mdless:deleteTask", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  try {
    const raw = await readFile(safe, "utf8");
    const { data } = parseFrontMatter(raw);
    if (data.sourceId) {
      const projectSlug = basename(dirname(dirname(safe)));
      await dismissProjectSource(projectSlug, data.sourceId);
    }
  } catch {
    // Task may already be missing.
  }
  stopRun(safe);
  await deleteAgentLog(safe);
  await deleteTask(safe);
});
ipcMain.handle("mdless:mergeTask", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  const raw = await readFile(safe, "utf8");
  const { data } = parseFrontMatter(raw);
  if (!data.pr) throw new Error("This task has no pull request to merge.");
  const projectSlug = basename(dirname(dirname(safe)));
  const target = await resolveProjectPath(projectSlug);
  void runMerger({
    taskFile: safe,
    projectPath: target.path,
    prUrl: data.pr,
    worktreePath: data.worktree || null,
    mergedBranch: data.branch || null,
  });
});
// Restarts the agent of a task left in Build or Shipping with no agent running,
// eg after the app restarted. It continues the same Claude session when it can.
ipcMain.handle("mdless:resumeTask", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  if (getPlanningSnapshot()[safe]?.status === "running") throw new Error("An agent is already working on this task.");
  const { data } = parseFrontMatter(await readFile(safe, "utf8"));
  const projectSlug = basename(dirname(dirname(safe)));
  const target = await resolveProjectPath(projectSlug);
  if (data.status === "build") {
    void runBuilder({
      taskFile: safe,
      projectSlug,
      projectPath: target.path,
      taskSlug: basename(safe, ".md"),
      isNoProject: target.isNoProject,
      resume: true,
    });
  } else if (data.status === "shipping") {
    if (!data.pr) throw new Error("This task has no pull request to merge.");
    void runMerger({
      taskFile: safe,
      projectPath: target.path,
      prUrl: data.pr,
      worktreePath: data.worktree || null,
      mergedBranch: data.branch || null,
      resume: true,
    });
  } else {
    throw new Error("Only tasks in Build or Shipping can resume.");
  }
});
ipcMain.handle("mdless:readAgentLog", (_event, file: string) => readAgentLog(assertInsideHome(file)));
ipcMain.handle("mdless:readPr", (_event, url: string) => readPrDetails(url));
ipcMain.handle("mdless:openExternal", async (_event, url: string) => {
  if (!/^https?:\/\//i.test(url)) throw new Error("Refused non-http URL");
  await shell.openExternal(url);
});
ipcMain.handle("mdless:readTask", (_event, file: string) => readFile(assertInsideHome(file), "utf8"));
ipcMain.handle("mdless:writeTask", (_event, file: string, content: string) => writeFile(assertInsideHome(file), content, "utf8"));
ipcMain.handle("mdless:saveAsset", (_event, input: AssetInput) => saveAsset(input));
ipcMain.handle("mdless:readAsset", (_event, ref: string, contextFile?: string) =>
  contextFile ? readPlanAsset(assertInsideHome(contextFile), ref) : readAsset(ref),
);
ipcMain.handle("mdless:openFile", async (_event, file: string) => {
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
});

app.whenReady().then(async () => {
  // In development the app runs inside the Electron binary, so the Dock shows
  // the Electron icon unless we set ours.
  if (process.platform === "darwin") {
    if (headless) app.dock?.hide();
    else app.dock?.setIcon(icon);
  }
  onPlanningChange((snapshot) => window?.webContents.send("mdless:planning", snapshot));
  theme = (await readSettings()).theme;
  nativeTheme.themeSource = theme;
  // Repaint the window background after each switch.
  nativeTheme.on("updated", () => window?.setBackgroundColor(windowBackground()));
  await migrateTasksFolders();
  await watchHome();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Agents run as children of the app, so they cannot outlive it. Stop them and
// say why in their log. The task keeps its status and shows Resume next time.
app.on("before-quit", () => interruptAllRuns("Interrupted: the app was closed"));

app.on("window-all-closed", () => {
  watcher?.close();
  if (process.platform !== "darwin") app.quit();
});
