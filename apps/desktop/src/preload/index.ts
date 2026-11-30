import { contextBridge, ipcRenderer } from "electron";
import type { MdlessApi } from "../shared/api";

const api: MdlessApi = {
  platform: process.platform,
  home: () => ipcRenderer.invoke("mdless:home"),
  findRepos: () => ipcRenderer.invoke("mdless:findRepos"),
  listProjects: () => ipcRenderer.invoke("mdless:listProjects"),
  addProjects: (paths) => ipcRenderer.invoke("mdless:addProjects", paths),
  removeProject: (slug) => ipcRenderer.invoke("mdless:removeProject", slug),
  listPlans: () => ipcRenderer.invoke("mdless:listPlans"),
  createPlan: (project, title, images) => ipcRenderer.invoke("mdless:createPlan", project, title, images),
  openFile: (file) => ipcRenderer.invoke("mdless:openFile", file),
  onChange: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("mdless:changed", listener);
    return () => ipcRenderer.removeListener("mdless:changed", listener);
  },
};

contextBridge.exposeInMainWorld("mdless", api);
