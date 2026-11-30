import type { FoundRepo, Plan, PlanImage, Project } from "@mdless/core";

export type { FoundRepo, Plan, PlanImage, Project };

// What the main process offers to the window, through the preload script.
export type MdlessApi = {
  platform: string;
  home: () => Promise<string>;
  findRepos: () => Promise<FoundRepo[]>;
  listProjects: () => Promise<Project[]>;
  addProjects: (paths: string[]) => Promise<Project[]>;
  removeProject: (slug: string) => Promise<void>;
  listPlans: () => Promise<Plan[]>;
  createPlan: (project: string, title: string, images?: PlanImage[]) => Promise<string>;
  openFile: (file: string) => Promise<void>;
  // Calls back when a file changes in the mdless home. Returns a function that stops it.
  onChange: (callback: () => void) => () => void;
};
