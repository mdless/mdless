import { contextBridge, ipcRenderer } from "electron";
import type { MdlessApi, PlanningStatus } from "../shared/api";

const api: MdlessApi = {
  platform: process.platform,
  home: () => ipcRenderer.invoke("mdless:home"),
  getTheme: () => ipcRenderer.invoke("mdless:getTheme"),
  setTheme: (theme) => ipcRenderer.invoke("mdless:setTheme", theme),
  findRepos: () => ipcRenderer.invoke("mdless:findRepos"),
  listProjects: () => ipcRenderer.invoke("mdless:listProjects"),
  addProjects: (paths) => ipcRenderer.invoke("mdless:addProjects", paths),
  removeProject: (slug) => ipcRenderer.invoke("mdless:removeProject", slug),
  updateProjectSources: (slug, sources) => ipcRenderer.invoke("mdless:updateProjectSources", slug, sources),
  syncSources: (projectSlug) => ipcRenderer.invoke("mdless:syncSources", projectSlug),
  listTasks: () => ipcRenderer.invoke("mdless:listTasks"),
  createTask: (project, prompt, images) => ipcRenderer.invoke("mdless:createTask", project, prompt, images),
  replan: (file) => ipcRenderer.invoke("mdless:replan", file),
  commentOnTask: (file, comment) => ipcRenderer.invoke("mdless:commentOnTask", file, comment),
  regenerateTitle: (file) => ipcRenderer.invoke("mdless:regenerateTitle", file),
  launchBuild: (file) => ipcRenderer.invoke("mdless:launchBuild", file),
  resumeTask: (file) => ipcRenderer.invoke("mdless:resumeTask", file),
  mergeTask: (file) => ipcRenderer.invoke("mdless:mergeTask", file),
  readAgentLog: (file) => ipcRenderer.invoke("mdless:readAgentLog", file),
  readPr: (url) => ipcRenderer.invoke("mdless:readPr", url),
  openExternal: (url) => ipcRenderer.invoke("mdless:openExternal", url),
  listPlanning: () => ipcRenderer.invoke("mdless:listPlanning"),
  readTask: (file) => ipcRenderer.invoke("mdless:readTask", file),
  writeTask: (file, content) => ipcRenderer.invoke("mdless:writeTask", file, content),
  deleteTask: (file) => ipcRenderer.invoke("mdless:deleteTask", file),
  saveAsset: (input) => ipcRenderer.invoke("mdless:saveAsset", input),
  readAsset: (ref, contextFile) => ipcRenderer.invoke("mdless:readAsset", ref, contextFile),
  openFile: (file) => ipcRenderer.invoke("mdless:openFile", file),
  onChange: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("mdless:changed", listener);
    return () => ipcRenderer.removeListener("mdless:changed", listener);
  },
  onPlanningChange: (callback) => {
    const listener = (_event: unknown, snapshot: Record<string, PlanningStatus>) => callback(snapshot);
    ipcRenderer.on("mdless:planning", listener);
    return () => ipcRenderer.removeListener("mdless:planning", listener);
  },
};

contextBridge.exposeInMainWorld("mdless", api);
