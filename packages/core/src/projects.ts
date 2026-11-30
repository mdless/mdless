import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { githubSlug, readOriginUrl } from "./git.ts";
import { mdlessHome, projectsDir, tasksDir } from "./home.ts";

export const NO_PROJECT_SLUG = "no-project";

// Built-in workspace rooted at ~/ for general machine tasks not tied to a repo.
export function noProject(): Project {
  return {
    slug: NO_PROJECT_SLUG,
    name: "No project",
    path: homedir(),
    remote: null,
    github: null,
    addedAt: "",
  };
}

export const SOURCE_KINDS = ["github", "sentry", "linear", "jira"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

// A project is a git repository that the user added to mdless. Its data lives
// in ~/.mdless/projects/<slug>/: project.json, and the tasks in tasks/.
export type Project = {
  slug: string;
  name: string;
  path: string;
  remote: string | null;
  github: string | null;
  addedAt: string;
  // Enabled external sources pulled into Backlog via Claude sync.
  // When omitted, defaults to ["github"] if the project has a GitHub repo.
  sources?: SourceKind[];
  dismissedSources?: string[];
};

export function slugify(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "untitled"
  );
}

export async function listProjects(home = mdlessHome()): Promise<Project[]> {
  let slugs: string[];
  try {
    slugs = await readdir(projectsDir(home));
  } catch {
    return [];
  }
  const projects = await Promise.all(
    slugs.map(async (slug) => {
      try {
        const data = JSON.parse(await readFile(join(projectsDir(home), slug, "project.json"), "utf8"));
        return { ...data, slug } as Project;
      } catch {
        return null;
      }
    }),
  );
  return projects.filter((project): project is Project => project !== null).sort((a, b) => a.name.localeCompare(b.name));
}

// Adds a repository as a project. Adding the same path twice returns the
// project that already exists.
export async function addProject(repoPath: string, home = mdlessHome()): Promise<Project> {
  const existing = await listProjects(home);
  const same = existing.find((project) => project.path === repoPath);
  if (same) return same;

  const name = basename(repoPath);
  const taken = new Set(existing.map((project) => project.slug));
  let slug = slugify(name);
  for (let i = 2; taken.has(slug); i++) slug = `${slugify(name)}-${i}`;

  const remote = await readOriginUrl(repoPath);
  const project: Project = { slug, name, path: repoPath, remote, github: githubSlug(remote), addedAt: new Date().toISOString() };
  const dir = join(projectsDir(home), slug);
  await mkdir(tasksDir(slug, home), { recursive: true });
  const { slug: _, ...data } = project;
  await writeFile(join(dir, "project.json"), JSON.stringify(data, null, 2) + "\n");
  return project;
}

// Removes the project and its tasks from mdless. The repository is not touched.
export async function removeProject(slug: string, home = mdlessHome()): Promise<void> {
  await rm(join(projectsDir(home), slug), { recursive: true, force: true });
}

async function patchProjectJson(slug: string, updater: (data: Record<string, unknown>) => void, home = mdlessHome()): Promise<Project> {
  const file = join(projectsDir(home), slug, "project.json");
  const data = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  updater(data);
  await writeFile(file, JSON.stringify(data, null, 2) + "\n");
  return { ...data, slug } as Project;
}

export function resolveProjectSources(project: Pick<Project, "github" | "sources">): SourceKind[] {
  if (Array.isArray(project.sources)) {
    return project.sources.filter((s): s is SourceKind => (SOURCE_KINDS as readonly string[]).includes(s));
  }
  return project.github ? ["github"] : [];
}

export async function updateProjectSources(slug: string, sources: SourceKind[], home = mdlessHome()): Promise<Project> {
  const unique = [...new Set(sources.filter((s): s is SourceKind => (SOURCE_KINDS as readonly string[]).includes(s)))];
  return patchProjectJson(
    slug,
    (data) => {
      data.sources = unique;
    },
    home,
  );
}

// Records an imported external source ID as dismissed so deleting a task
// prevents the next sync from re-importing the same issue/error.
export async function dismissProjectSource(slug: string, sourceId: string, home = mdlessHome()): Promise<void> {
  if (!sourceId || slug === NO_PROJECT_SLUG) return;
  try {
    await patchProjectJson(
      slug,
      (data) => {
        const list = Array.isArray(data.dismissedSources) ? (data.dismissedSources as string[]) : [];
        if (!list.includes(sourceId)) {
          data.dismissedSources = [...list, sourceId];
        }
      },
      home,
    );
  } catch {
    // Project may not exist (e.g. deleted).
  }
}
