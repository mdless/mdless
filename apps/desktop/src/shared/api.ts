import type { FoundRepo, Plan, PlanImage, Project } from "@mdless/core";

export type { FoundRepo, Plan, PlanImage, Project };

export type PlanningStatus = {
  status: "running" | "error";
  detail: string;
  startedAt: number;
};

// What the main process offers to the window, through the preload script.
export type MdlessApi = {
  platform: string;
  home: () => Promise<string>;
  findRepos: () => Promise<FoundRepo[]>;
  listProjects: () => Promise<Project[]>;
  addProjects: (paths: string[]) => Promise<Project[]>;
  removeProject: (slug: string) => Promise<void>;
  listPlans: () => Promise<Plan[]>;
  createPlan: (project: string, prompt: string, images?: PlanImage[]) => Promise<string>;
  replan: (file: string) => Promise<void>;
  listPlanning: () => Promise<Record<string, PlanningStatus>>;
  readPlan: (file: string) => Promise<string>;
  writePlan: (file: string, content: string) => Promise<void>;
  addPlanImage: (file: string, image: PlanImage) => Promise<string>;
  readPlanAsset: (file: string, relativePath: string) => Promise<{ mimeType: string; data: Uint8Array } | null>;
  openFile: (file: string) => Promise<void>;
  // Calls back when a file changes in the mdless home. Returns a function that stops it.
  onChange: (callback: () => void) => () => void;
  onPlanningChange: (callback: (snapshot: Record<string, PlanningStatus>) => void) => () => void;
};
