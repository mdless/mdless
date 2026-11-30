import {
  NO_PROJECT_SLUG,
  addProject,
  createPlan,
  findGitRepos,
  listPlans,
  listProjects,
  mdlessHome,
  noProject,
  parseFrontMatter,
  readPlanAsset,
  removeProject,
  savePlanImage,
  type PlanImage,
} from "@mdless/core";
import { BrowserWindow, app, ipcMain, shell } from "electron";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import icon from "../../resources/icon.png?asset";
import { getPlanningSnapshot, onPlanningChange, runPlanner } from "./planner";

function assertInsideHome(file: string): string {
  const home = resolve(mdlessHome());
  const target = resolve(file);
  if (target !== home && !target.startsWith(home + sep)) throw new Error("Refused path outside mdless home");
  return target;
}

let window: BrowserWindow | null = null;
let watcher: FSWatcher | null = null;

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    title: "mdless",
    backgroundColor: "#ffffff",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    icon,
    webPreferences: { preload: join(__dirname, "../preload/index.js"), sandbox: false },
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
ipcMain.handle("mdless:createPlan", async (_event, project: string, prompt: string, images?: PlanImage[]) => {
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
ipcMain.handle("mdless:readPlan", (_event, file: string) => readFile(assertInsideHome(file), "utf8"));
ipcMain.handle("mdless:writePlan", (_event, file: string, content: string) => writeFile(assertInsideHome(file), content, "utf8"));
ipcMain.handle("mdless:addPlanImage", (_event, file: string, image: PlanImage) => savePlanImage(assertInsideHome(file), image));
ipcMain.handle("mdless:readPlanAsset", (_event, file: string, relativePath: string) =>
  readPlanAsset(assertInsideHome(file), relativePath),
);
ipcMain.handle("mdless:openFile", async (_event, file: string) => {
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
});

app.whenReady().then(async () => {
  // In development the app runs inside the Electron binary, so the Dock shows
  // the Electron icon unless we set ours.
  if (process.platform === "darwin") app.dock?.setIcon(icon);
  onPlanningChange((snapshot) => window?.webContents.send("mdless:planning", snapshot));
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
