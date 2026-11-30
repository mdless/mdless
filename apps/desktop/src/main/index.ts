import {
  NO_PROJECT_SLUG,
  addProject,
  isTheme,
  createPlan,
  deletePlan,
  findGitRepos,
  listPlans,
  listProjects,
  mdlessHome,
  noProject,
  parseFrontMatter,
  readAsset,
  readPlanAsset,
  readSettings,
  removeProject,
  saveAsset,
  writeSettings,
  type AssetInput,
  type Theme,
} from "@mdless/core";
import { BrowserWindow, app, ipcMain, nativeTheme, shell } from "electron";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import icon from "../../resources/icon.png?asset";
import {
  deleteAgentLog,
  getPlanningSnapshot,
  onPlanningChange,
  readAgentLog,
  readPrDetails,
  runBuilder,
  runPlanner,
  stopRun,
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

// Tells the window when a project or a plan changes on disk, so the page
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
async function resolveProjectPath(slug: string): Promise<{ path: string; isNoProject: boolean }> {
  if (slug === NO_PROJECT_SLUG) return { path: noProject().path, isNoProject: true };
  const projects = await listProjects();
  const found = projects.find((p) => p.slug === slug);
  return found ? { path: found.path, isNoProject: false } : { path: noProject().path, isNoProject: true };
}

ipcMain.handle("mdless:listPlans", () => listPlans());
ipcMain.handle("mdless:listPlanning", () => getPlanningSnapshot());
ipcMain.handle("mdless:createPlan", async (_event, project: string, prompt: string, images?: AssetInput[]) => {
  const file = await createPlan(project, prompt, { images, status: "plan", prompt });
  const target = await resolveProjectPath(project);
  void runPlanner({ planFile: file, projectPath: target.path, prompt, isNoProject: target.isNoProject });
  return file;
});
ipcMain.handle("mdless:replan", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  const raw = await readFile(safe, "utf8");
  const { body } = parseFrontMatter(raw);
  const projectSlug = basename(dirname(dirname(safe)));
  const target = await resolveProjectPath(projectSlug);
  void runPlanner({ planFile: safe, projectPath: target.path, prompt: body.trim(), isNoProject: target.isNoProject });
});
ipcMain.handle("mdless:launchBuild", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  const projectSlug = basename(dirname(dirname(safe)));
  const planSlug = basename(safe, ".md");
  const target = await resolveProjectPath(projectSlug);
  void runBuilder({
    planFile: safe,
    projectSlug,
    projectPath: target.path,
    planSlug,
    isNoProject: target.isNoProject,
  });
});
// Deletes a task: stops its agent, then removes its log and its plan file.
// The repository, the branch and the worktree stay as they are.
ipcMain.handle("mdless:deletePlan", async (_event, file: string) => {
  const safe = assertInsideHome(file);
  stopRun(safe);
  await deleteAgentLog(safe);
  await deletePlan(safe);
});
ipcMain.handle("mdless:readAgentLog", (_event, file: string) => readAgentLog(assertInsideHome(file)));
ipcMain.handle("mdless:readPr", (_event, url: string) => readPrDetails(url));
ipcMain.handle("mdless:openExternal", async (_event, url: string) => {
  if (!/^https?:\/\//i.test(url)) throw new Error("Refused non-http URL");
  await shell.openExternal(url);
});
ipcMain.handle("mdless:readPlan", (_event, file: string) => readFile(assertInsideHome(file), "utf8"));
ipcMain.handle("mdless:writePlan", (_event, file: string, content: string) => writeFile(assertInsideHome(file), content, "utf8"));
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
  await watchHome();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  watcher?.close();
  if (process.platform !== "darwin") app.quit();
});
