// Kept here instead of imported from @mdless/core: the core reads files with
// node:fs, which does not exist in the window.
import type { Task, Project, SourceKind } from "../../shared/api";

export const NO_PROJECT_SLUG = "no-project";
export const NO_PROJECT: Project = {
  slug: NO_PROJECT_SLUG,
  name: "No project",
  path: "~/",
  remote: null,
  github: null,
  addedAt: "",
};

export const STATUSES = ["backlog", "plan", "build", "review", "shipping", "done"] as const;
export type Status = (typeof STATUSES)[number];

// A task in Build or Shipping with no agent running in this app, eg after the
// app restarted in the middle of a build. A failed run has its own status.
export function isAgentStopped(task: Pick<Task, "status">, planningState: { status: string } | null | undefined): boolean {
  return (task.status === "build" || task.status === "shipping") && !planningState;
}

export const STATUS_LABELS: Record<Status, string> = {
  backlog: "Backlog",
  plan: "Plan",
  build: "Build",
  review: "Review",
  shipping: "Shipping",
  done: "Done",
};

export const STATUS_HINTS: Partial<Record<Status, string>> = {
  backlog: "Ideas and requests, not planned yet",
  shipping: "Deploy, monitor, communicate",
};

// "6m", "2h", "3d", "5w": the age of a date, as short as the list needs.
export function age(time: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - time) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d`;
  return `${Math.round(days / 7)}w`;
}

const HOME = /^\/(Users|home)\/[^/]+/;
export function tildify(path: string): string {
  return path.replace(HOME, "~");
}

// A color for each project, by its place in the list, so that projects next
// to each other never share a color.
const COLORS = ["#0070f3", "#7c3aed", "#16a34a", "#f5a623", "#e5484d", "#0d9488", "#db2777", "#52525b"];
export function projectColor(slug: string, slugs: string[]): string {
  return COLORS[Math.max(0, slugs.indexOf(slug)) % COLORS.length];
}

export const SOURCE_OPTIONS: ReadonlyArray<{ id: SourceKind; name: string; description: string }> = [
  { id: "github", name: "GitHub Issues", description: "Open issues from this repository" },
  { id: "sentry", name: "Sentry", description: "Unresolved production errors" },
  { id: "linear", name: "Linear", description: "Open issues and triage items" },
  { id: "jira", name: "Jira", description: "Open tickets for this project" },
];

export function enabledProjectSources(project: Pick<Project, "github" | "sources">): SourceKind[] {
  if (Array.isArray(project.sources)) return project.sources;
  return project.github ? ["github"] : [];
}

export function formatSourceLabel(task: Pick<Task, "source" | "sourceId" | "sourceUrl">): string | null {
  if (!task.source) return null;
  if (task.source === "github") {
    const num = task.sourceId?.match(/#(\d+)$/)?.[1] ?? task.sourceUrl?.match(/\/issues\/(\d+)/)?.[1];
    return num ? `GitHub #${num}` : "GitHub";
  }
  if (task.source === "sentry") return "Sentry";
  if (task.source === "linear") {
    const key = task.sourceId?.replace(/^linear:/, "");
    return key ? `Linear ${key}` : "Linear";
  }
  if (task.source === "jira") {
    const key = task.sourceId?.replace(/^jira:/, "");
    return key ? `Jira ${key}` : "Jira";
  }
  return task.source;
}
