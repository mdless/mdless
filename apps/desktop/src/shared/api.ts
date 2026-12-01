import type {
  AssetInput,
  FoundRepo,
  Task,
  TaskImage,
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
  Task,
  TaskImage,
  Project,
  SourceKind,
  SourceSyncError,
  StoredAsset,
  SyncSourcesResult,
  Theme,
};

// One line of ~/.mdless/runs/<project>/<task>.jsonl. Logs written before
// `tool_result` and the optional fields existed still read fine.
export type AgentLogEntry = {
  at: number;
  kind: "status" | "tool" | "tool_result" | "text" | "error" | "comment";
  // The status, the agent's message (Markdown), the friendly phrase of a tool
  // call, the output of a tool (cut to a few KB), the error or the comment.
  text: string;
  // "tool" and "tool_result": the id of the tool call, to pair them.
  id?: string;
  // "tool": the tool name and what it works on (command, file, pattern…).
  tool?: string;
  input?: string;
  // "tool_result": the tool failed.
  isError?: boolean;
};

export type PlanningStatus = {
  kind: "plan" | "build" | "merge";
  status: "running" | "error";
  detail: string;
  startedAt: number;
  // The agent is revising the plan after a comment on one of its lines.
  revising?: boolean;
};

// A comment on one line of a plan, for the agent.
export type LineComment = {
  // 1-based line number in the plan body (the file without its front matter).
  lineNumber: number;
  // The Markdown of that line, as written in the plan.
  line: string;
  comment: string;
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
  listTasks: () => Promise<Task[]>;
  createTask: (project: string, prompt: string, images?: AssetInput[]) => Promise<string>;
  replan: (file: string) => Promise<void>;
  // Sends the comment to the agent that wrote the plan. It revises the plan.
  commentOnTask: (file: string, comment: LineComment) => Promise<void>;
  regenerateTitle: (file: string) => Promise<string | null>;
  launchBuild: (file: string) => Promise<void>;
  // Restarts the agent of a task left in Build or Shipping with no agent
  // running. It continues the same session when it can.
  resumeTask: (file: string) => Promise<void>;
  mergeTask: (file: string) => Promise<void>;
  readAgentLog: (file: string) => Promise<AgentLogEntry[]>;
  readPr: (url: string) => Promise<PrDetails>;
  openExternal: (url: string) => Promise<void>;
  listPlanning: () => Promise<Record<string, PlanningStatus>>;
  readTask: (file: string) => Promise<string>;
  writeTask: (file: string, content: string) => Promise<void>;
  deleteTask: (file: string) => Promise<void>;
  saveAsset: (input: AssetInput) => Promise<StoredAsset>;
  readAsset: (ref: string, contextFile?: string) => Promise<{ mimeType: string; data: Uint8Array } | null>;
  openFile: (file: string) => Promise<void>;
  // Calls back when a file changes in the mdless home. Returns a function that stops it.
  onChange: (callback: () => void) => () => void;
  onPlanningChange: (callback: (snapshot: Record<string, PlanningStatus>) => void) => () => void;
};
