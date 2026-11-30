import type {
  AssetInput,
  FoundRepo,
  Plan,
  PlanImage,
  Project,
  SourceKind,
  SourceSyncError,
  StoredAsset,
  SyncSourcesResult,
  Theme,
} from "@mdless/core";

export type {
  AssetInput,
  FoundRepo,
  Plan,
  PlanImage,
  Project,
  SourceKind,
  SourceSyncError,
  StoredAsset,
  SyncSourcesResult,
  Theme,
};

export type AgentLogEntry = {
  at: number;
  kind: "status" | "tool" | "text" | "error";
  text: string;
};

export type PlanningStatus = {
  kind: "plan" | "build" | "merge";
  status: "running" | "error";
  detail: string;
  startedAt: number;
};

export type PrDetails = {
  title: string;
  body: string;
  state: string;
  url: string;
};

// What the main process offers to the window, through the preload script.
export type MdlessApi = {
  platform: string;
  home: () => Promise<string>;
  getTheme: () => Promise<Theme>;
  setTheme: (theme: Theme) => Promise<void>;
  findRepos: () => Promise<FoundRepo[]>;
  listProjects: () => Promise<Project[]>;
  addProjects: (paths: string[]) => Promise<Project[]>;
  removeProject: (slug: string) => Promise<void>;
  updateProjectSources: (slug: string, sources: SourceKind[]) => Promise<Project>;
  syncSources: (projectSlug?: string) => Promise<SyncSourcesResult>;
  listPlans: () => Promise<Plan[]>;
  createPlan: (project: string, prompt: string, images?: AssetInput[]) => Promise<string>;
  replan: (file: string) => Promise<void>;
  regenerateTitle: (file: string) => Promise<string | null>;
  launchBuild: (file: string) => Promise<void>;
  mergeTask: (file: string) => Promise<void>;
  readAgentLog: (file: string) => Promise<AgentLogEntry[]>;
  readPr: (url: string) => Promise<PrDetails>;
  openExternal: (url: string) => Promise<void>;
  listPlanning: () => Promise<Record<string, PlanningStatus>>;
  readPlan: (file: string) => Promise<string>;
  writePlan: (file: string, content: string) => Promise<void>;
  deletePlan: (file: string) => Promise<void>;
  saveAsset: (input: AssetInput) => Promise<StoredAsset>;
  readAsset: (ref: string, contextFile?: string) => Promise<{ mimeType: string; data: Uint8Array } | null>;
  openFile: (file: string) => Promise<void>;
  // Calls back when a file changes in the mdless home. Returns a function that stops it.
  onChange: (callback: () => void) => () => void;
  onPlanningChange: (callback: (snapshot: Record<string, PlanningStatus>) => void) => () => void;
};
