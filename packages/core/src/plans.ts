import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { mdlessHome, projectsDir } from "./home.ts";
import { listProjects, slugify } from "./projects.ts";

// The stages of a plan, in the order of the flow. The plans page shows one
// group per stage, in this order.
export const STATUSES = ["backlog", "plan", "build", "review", "shipping", "done"] as const;
export type Status = (typeof STATUSES)[number];

export type Task = { text: string; done: boolean };
export type Phase = { title: string; tasks: Task[] };

export type Plan = {
  file: string;
  slug: string;
  project: string;
  title: string;
  status: Status;
  source: string | null;
  phases: Phase[];
  tasksDone: number;
  tasksTotal: number;
  updatedAt: number;
};

// Reads the front matter between the first two "---" lines. Only flat
// "key: value" pairs, which is all a plan needs.
export function parseFrontMatter(text: string): { data: Record<string, string>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (pair) data[pair[1]] = pair[2].trim().replace(/^["']|["']$/g, "");
  }
  return { data, body: text.slice(match[0].length) };
}

// A plan is a Markdown file:
//   - the first "# " heading is the title (the file name when there is none)
//   - each "## " heading starts a phase
//   - each "- [ ]" or "- [x]" line is a task of the current phase
//   - "status" in the front matter is the stage (backlog when missing)
export function parsePlan(text: string, fileName = "untitled.md") {
  const { data, body } = parseFrontMatter(text);
  let title: string | null = null;
  const phases: Phase[] = [];
  let current: Phase | null = null;

  for (const line of body.split(/\r?\n/)) {
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/);
    if (h1 && title === null) title = h1[1];
    else if (h2) phases.push((current = { title: h2[1], tasks: [] }));
    else if (task) {
      if (!current) phases.push((current = { title: "Tasks", tasks: [] }));
      current.tasks.push({ text: task[2], done: task[1] !== " " });
    }
  }

  const status = (STATUSES as readonly string[]).includes(data.status) ? (data.status as Status) : "backlog";
  const tasks = phases.flatMap((phase) => phase.tasks);
  return {
    title: title ?? basename(fileName, ".md").replace(/[-_]+/g, " "),
    status,
    source: data.source || null,
    phases: phases.filter((phase) => phase.tasks.length > 0),
    tasksDone: tasks.filter((task) => task.done).length,
    tasksTotal: tasks.length,
  };
}

export async function listPlans(home = mdlessHome()): Promise<Plan[]> {
  const projects = await listProjects(home);
  const perProject = await Promise.all(
    projects.map(async (project) => {
      const dir = join(projectsDir(home), project.slug, "plans");
      let files: string[];
      try {
        files = (await readdir(dir)).filter((file) => file.endsWith(".md"));
      } catch {
        return [];
      }
      return Promise.all(
        files.map(async (name) => {
          const file = join(dir, name);
          const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
          return { ...parsePlan(text, name), file, slug: basename(name, ".md"), project: project.slug, updatedAt: info.mtimeMs };
        }),
      );
    }),
  );
  return perProject.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

// Creates an empty plan in the backlog of the project, and returns its file.
export async function createPlan(project: string, title: string, home = mdlessHome()): Promise<string> {
  const dir = join(projectsDir(home), project, "plans");
  const existing = new Set(await readdir(dir).catch(() => [] as string[]));
  let slug = slugify(title);
  for (let i = 2; existing.has(`${slug}.md`); i++) slug = `${slugify(title)}-${i}`;
  const file = join(dir, `${slug}.md`);
  const today = new Date().toISOString().slice(0, 10);
  await writeFile(
    file,
    `---\nstatus: backlog\nsource: manual\ncreated: ${today}\n---\n\n# ${title.trim()}\n\n## Phase 1\n\n- [ ] \n`,
    { flag: "wx" },
  );
  return file;
}
