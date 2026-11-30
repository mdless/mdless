import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { claudeCommand } from "./claude.ts";
import { mdlessHome } from "./home.ts";
import { createTask, deleteTask, listTasks, parseTask } from "./tasks.ts";
import { listProjects, resolveProjectSources, SOURCE_KINDS, type Project, type SourceKind } from "./projects.ts";

const execFileAsync = promisify(execFile);

export type SourceDefinition = {
  id: SourceKind;
  name: string;
  description: string;
  promptInstruction: (project: Project) => string;
};

// Adding a new issue tracker is just adding one entry here — its toggle
// automatically appends the corresponding instruction to the Claude sync prompt.
export const SOURCE_CATALOG: readonly SourceDefinition[] = [
  {
    id: "github",
    name: "GitHub Issues",
    description: "Open issues from this repository",
    promptInstruction: (project) =>
      project.github
        ? `- **github**: Fetch open GitHub issues for \`${project.github}\` using the \`gh\` CLI or any GitHub MCP tool. Set \`source: "github"\`, \`sourceId: "github:${project.github}#<number>"\`, and \`sourceUrl\` to the issue URL.`
        : `- **github**: Fetch open GitHub issues for the git repository in \`${project.path}\` using \`gh\` or any GitHub MCP tool. Set \`source: "github"\`, \`sourceId: "github:<owner>/<repo>#<number>"\`, and \`sourceUrl\` to the issue URL.`,
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Unresolved production errors",
    promptInstruction: (project) =>
      `- **sentry**: Fetch unresolved Sentry issues/errors for project "${project.name}"${project.github ? ` (repo \`${project.github}\`)` : ""} using any available Sentry MCP tool, CLI, or configured environment. Set \`source: "sentry"\`, \`sourceId: "sentry:<issue-id>"\`, and \`sourceUrl\` to the Sentry permalink.`,
  },
  {
    id: "linear",
    name: "Linear",
    description: "Open issues and triage items",
    promptInstruction: (project) =>
      `- **linear**: Fetch open or triage Linear issues for project "${project.name}" using any available Linear MCP tool or CLI. Set \`source: "linear"\`, \`sourceId: "linear:<identifier>"\` (e.g. \`linear:ENG-42\`), and \`sourceUrl\` to the Linear issue URL.`,
  },
  {
    id: "jira",
    name: "Jira",
    description: "Open tickets assigned to this project",
    promptInstruction: (project) =>
      `- **jira**: Fetch open Jira tickets for project "${project.name}" using any available Jira MCP tool or CLI. Set \`source: "jira"\`, \`sourceId: "jira:<key>"\` (e.g. \`jira:APP-123\`), and \`sourceUrl\` to the Jira ticket URL.`,
  },
];

export type IncomingSourceItem = {
  source: SourceKind;
  sourceId: string;
  sourceUrl?: string;
  title: string;
  body: string;
};

export type SourceSyncError = {
  project: string;
  source: string;
  message: string;
};

export type SyncSourcesResult = {
  imported: string[];
  removed: string[];
  skipped: number;
  errors: SourceSyncError[];
};

export type ClaudeSyncPayload = {
  items: IncomingSourceItem[];
  staleSourceIds: string[];
  errors: Array<{ source: string; message: string }>;
};

const SYNC_JSON_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          source: { type: "string", enum: [...SOURCE_KINDS] },
          sourceId: { type: "string" },
          sourceUrl: { type: "string" },
          title: { type: "string" },
          body: { type: "string" },
        },
        required: ["source", "sourceId", "title", "body"],
      },
    },
    staleSourceIds: {
      type: "array",
      items: { type: "string" },
    },
    errors: {
      type: "array",
      items: {
        type: "object",
        properties: {
          source: { type: "string" },
          message: { type: "string" },
        },
        required: ["source", "message"],
      },
    },
  },
  required: ["items", "staleSourceIds", "errors"],
});

export function buildSourcesSyncPrompt(
  project: Project,
  enabledSources: SourceKind[],
  seenSourceIds: string[],
  activeBacklogSourceIds: string[] = [],
): string {
  const instructions = enabledSources
    .map((id) => SOURCE_CATALOG.find((def) => def.id === id))
    .filter((def): def is SourceDefinition => Boolean(def))
    .map((def) => def.promptInstruction(project))
    .join("\n");

  const skipBlock =
    seenSourceIds.length > 0
      ? `\nAlready imported or dismissed (do NOT return these in \`items\`):\n${seenSourceIds.map((id) => `- ${id}`).join("\n")}\n`
      : "";

  const reconcileBlock =
    activeBacklogSourceIds.length > 0
      ? `\nCurrently in local Backlog (check each one; if it is now closed, resolved, deleted, or assigned to someone else, include its sourceId in \`staleSourceIds\`):\n${activeBacklogSourceIds.map((id) => `- ${id}`).join("\n")}\n`
      : "";

  return `You are syncing external issue trackers into mdless Backlog for project "${project.name}" (repo path: ${project.path}).

Rules:
- Read-only: do NOT modify any repository files, do NOT create commits, and do NOT modify remote issues.
- Use whatever authenticated tools, CLIs (e.g. \`gh\`), or MCP servers are available in this environment.
- Fetch up to 20 most recent/important open items per enabled source that are **still available to pick up**: open/unresolved AND either unassigned or assigned to the current user (skip items closed, resolved, deleted, or already assigned to another teammate).
- For each new item, write a crisp 5–6 word verb-first \`title\` (in the same language as the issue) and a concise Markdown \`body\` summarizing what happened, impact, and key context for a builder.
- Reconcile \`staleSourceIds\`: only include a sourceId from the local Backlog list when you confirmed it is closed, resolved, deleted, or assigned to someone else. Never mark an item stale if its source failed to load.
- If a source is unreachable or has no configured tool/auth, record a short human-readable message in \`errors\` for that source and continue syncing the other sources.
- Never stop to ask questions.

Enabled sources to sync:
${instructions}
${skipBlock}${reconcileBlock}
Return ONLY the structured JSON matching the schema with \`items\`, \`staleSourceIds\`, and \`errors\`.`;
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function parseClaudeSyncOutput(stdout: string): ClaudeSyncPayload {
  const raw = tryParseJson(stdout);
  if (!raw || typeof raw !== "object") {
    throw new Error("Could not parse sync response from Claude.");
  }

  const envelope = raw as Record<string, unknown>;
  let payload: unknown = envelope.structured_output ?? envelope;
  if (
    !envelope.structured_output &&
    typeof envelope.result === "string" &&
    !Array.isArray(envelope.items)
  ) {
    payload = tryParseJson(envelope.result) ?? payload;
  }

  if (!payload || typeof payload !== "object") {
    throw new Error("Claude sync returned an empty result.");
  }

  const obj = payload as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const rawStale = Array.isArray(obj.staleSourceIds) ? obj.staleSourceIds : [];
  const rawErrors = Array.isArray(obj.errors) ? obj.errors : [];

  const items: IncomingSourceItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const source = typeof e.source === "string" ? e.source.toLowerCase() : "";
    if (!(SOURCE_KINDS as readonly string[]).includes(source)) continue;
    const sourceId = typeof e.sourceId === "string" ? e.sourceId.trim() : "";
    const title = typeof e.title === "string" ? e.title.trim() : "";
    const body = typeof e.body === "string" ? e.body.trim() : "";
    const sourceUrl = typeof e.sourceUrl === "string" && e.sourceUrl.trim() ? e.sourceUrl.trim() : undefined;
    if (!sourceId || !title) continue;
    items.push({ source: source as SourceKind, sourceId, sourceUrl, title, body });
  }

  const staleSourceIds = [
    ...new Set(
      rawStale
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];

  const errors: Array<{ source: string; message: string }> = [];
  for (const entry of rawErrors) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const source = typeof e.source === "string" ? e.source.trim() : "sync";
    const message = typeof e.message === "string" ? e.message.trim() : "";
    if (message) errors.push({ source, message });
  }

  return { items, staleSourceIds, errors };
}

export async function runClaudeSourceSync(
  project: Project,
  enabledSources: SourceKind[],
  seenSourceIds: string[],
  activeBacklogSourceIds: string[] = [],
  env?: NodeJS.ProcessEnv,
): Promise<ClaudeSyncPayload> {
  const prompt = buildSourcesSyncPrompt(project, enabledSources, seenSourceIds, activeBacklogSourceIds);
  const runEnv: NodeJS.ProcessEnv = { ...(env ?? process.env) };
  delete runEnv.ELECTRON_RUN_AS_NODE;
  delete runEnv.CLAUDECODE;

  const { stdout } = await execFileAsync(
    claudeCommand(runEnv),
    [
      "-p",
      prompt,
      "--permission-mode",
      "plan",
      "--allowedTools",
      "Bash(gh issue list *)",
      "Bash(gh issue view *)",
      "mcp__github__list_issues",
      "mcp__github__get_issue",
      "mcp__github__search_issues",
      "mcp__github__list_issue_comments",
      "mcp__sentry__find_issues",
      "mcp__sentry__get_issue_details",
      "mcp__sentry__search_issues",
      "mcp__sentry__find_projects",
      "mcp__sentry__find_organizations",
      "mcp__sentry__list_issues",
      "mcp__sentry__get_issue",
      "mcp__linear__list_issues",
      "mcp__linear__get_issue",
      "mcp__linear__list_projects",
      "mcp__linear__list_teams",
      "mcp__jira__search_issues",
      "mcp__jira__get_issue",
      "mcp__jira__list_projects",
      "mcp__jira__search_jira_issues",
      "--disallowedTools",
      "Edit",
      "Write",
      "NotebookEdit",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--json-schema",
      SYNC_JSON_SCHEMA,
    ],
    {
      cwd: project.path,
      env: runEnv,
      timeout: 120_000,
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return parseClaudeSyncOutput(stdout);
}

export type SyncSourcesOptions = {
  home?: string;
  env?: NodeJS.ProcessEnv;
  canRemove?: (taskFile: string) => boolean;
  // Optional per-file lock/serializer so stale deletion never races with starting a planner run.
  withTaskLock?: <T>(taskFile: string, fn: () => Promise<T>) => Promise<T>;
  runSync?: (
    project: Project,
    enabledSources: SourceKind[],
    seenSourceIds: string[],
    activeBacklogSourceIds: string[],
  ) => Promise<ClaudeSyncPayload>;
};

export async function syncProjectSources(project: Project, options?: SyncSourcesOptions): Promise<SyncSourcesResult> {
  const home = options?.home ?? mdlessHome();
  const enabledSources = resolveProjectSources(project);
  if (enabledSources.length === 0) {
    return { imported: [], removed: [], skipped: 0, errors: [] };
  }

  const existingTasks = (await listTasks(home)).filter((p) => p.project === project.slug);
  const seen = new Set<string>();
  const backlogBySourceId = new Map<string, (typeof existingTasks)[number]>();
  for (const task of existingTasks) {
    if (task.sourceId) {
      seen.add(task.sourceId);
      if (task.status === "backlog" && task.source && enabledSources.includes(task.source as SourceKind)) {
        backlogBySourceId.set(task.sourceId, task);
      }
    }
  }
  for (const id of project.dismissedSources ?? []) {
    seen.add(id);
  }

  const activeBacklogSourceIds = [...backlogBySourceId.keys()];
  const runner =
    options?.runSync ??
    ((proj, sources, seenIds, backlogIds) => runClaudeSourceSync(proj, sources, seenIds, backlogIds, options?.env));

  let payload: ClaudeSyncPayload;
  try {
    payload = await runner(project, enabledSources, [...seen], activeBacklogSourceIds);
  } catch (err) {
    return {
      imported: [],
      removed: [],
      skipped: 0,
      errors: [
        {
          project: project.slug,
          source: enabledSources.join(", "),
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  // Only remove stale Backlog tasks from sources that synced cleanly without errors.
  // Serialize per-file with any active task transitions and revalidate immediately
  // before deleting so a newly started planner run can never lose its file.
  const failedSources = new Set(payload.errors.map((e) => e.source.toLowerCase()));
  const removed: string[] = [];
  const runLocked = options?.withTaskLock ?? (<T>(_file: string, fn: () => Promise<T>) => fn());
  for (const staleId of payload.staleSourceIds) {
    const task = backlogBySourceId.get(staleId);
    if (!task) continue;
    if (task.source && failedSources.has(task.source.toLowerCase())) continue;
    const deleted = await runLocked(task.file, async () => {
      if (options?.canRemove && !options.canRemove(task.file)) return false;
      try {
        const fresh = parseTask(await readFile(task.file, "utf8"));
        if (fresh.status !== "backlog" || fresh.sourceId !== staleId) return false;
      } catch {
        return false;
      }
      if (options?.canRemove && !options.canRemove(task.file)) return false;
      await deleteTask(task.file, home);
      return true;
    });
    if (deleted) removed.push(task.file);
  }

  const imported: string[] = [];
  let skipped = 0;

  for (const item of payload.items) {
    if (!enabledSources.includes(item.source)) continue;
    if (seen.has(item.sourceId)) {
      skipped++;
      continue;
    }
    seen.add(item.sourceId);
    const file = await createTask(project.slug, item.title, {
      home,
      status: "backlog",
      source: item.source,
      sourceId: item.sourceId,
      sourceUrl: item.sourceUrl,
      body: item.body,
    });
    imported.push(file);
  }

  return {
    imported,
    removed,
    skipped,
    errors: payload.errors.map((e) => ({ project: project.slug, source: e.source, message: e.message })),
  };
}

export async function syncAllProjectSources(
  options?: SyncSourcesOptions & { projectSlug?: string },
): Promise<SyncSourcesResult> {
  const home = options?.home ?? mdlessHome();
  const all = await listProjects(home);
  const targets = options?.projectSlug ? all.filter((p) => p.slug === options.projectSlug) : all;

  const imported: string[] = [];
  const removed: string[] = [];
  const errors: SourceSyncError[] = [];
  let skipped = 0;

  for (const project of targets) {
    const res = await syncProjectSources(project, options);
    imported.push(...res.imported);
    removed.push(...res.removed);
    skipped += res.skipped;
    errors.push(...res.errors);
  }

  return { imported, removed, skipped, errors };
}
