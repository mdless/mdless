import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { ASSET_PROTOCOL, mimeForExtension, readAsset, resolveAssetPath, saveAsset, type AssetInput } from "./assets.ts";
import { mdlessHome, projectsDir, tasksDir } from "./home.ts";
import { NO_PROJECT_SLUG, listProjects, slugify } from "./projects.ts";
import { deleteThreads } from "./threads.ts";

// The stages of a task, in the order of the flow. The tasks page shows one
// group per stage, in this order.
export const STATUSES = ["backlog", "plan", "build", "review", "shipping", "done"] as const;
export type Status = (typeof STATUSES)[number];

export type Step = { text: string; done: boolean };
export type Phase = { title: string; steps: Step[] };

export type Task = {
  file: string;
  slug: string;
  project: string;
  title: string;
  status: Status;
  source: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  branch: string | null;
  worktree: string | null;
  pr: string | null;
  phases: Phase[];
  stepsDone: number;
  stepsTotal: number;
  updatedAt: number;
};

// Reads the front matter between the first two "---" lines. Only flat
// "key: value" pairs, which is all a task needs.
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

// A task is a Markdown file. The front matter holds the task fields, the body is its plan:
//   - the first "# " heading is the title (the file name when there is none)
//   - each "## " heading starts a phase
//   - each "- [ ]" or "- [x]" line is a step of the current phase
//   - "status" in the front matter is the stage (backlog when missing)
export function parseTask(text: string, fileName = "untitled.md") {
  const { data, body } = parseFrontMatter(text);
  let title: string | null = null;
  const phases: Phase[] = [];
  let current: Phase | null = null;

  for (const line of body.split(/\r?\n/)) {
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    const step = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/);
    if (h1 && title === null) title = h1[1];
    else if (h2) phases.push((current = { title: h2[1], steps: [] }));
    else if (step) {
      if (!current) phases.push((current = { title: "Tasks", steps: [] }));
      current.steps.push({ text: step[2], done: step[1] !== " " });
    }
  }

  const status = (STATUSES as readonly string[]).includes(data.status) ? (data.status as Status) : "backlog";
  const steps = phases.flatMap((phase) => phase.steps);
  return {
    title: title ?? basename(fileName, ".md").replace(/[-_]+/g, " "),
    status,
    source: data.source || null,
    sourceId: data.sourceId || null,
    sourceUrl: data.sourceUrl || null,
    branch: data.branch || null,
    worktree: data.worktree || null,
    pr: data.pr || null,
    phases: phases.filter((phase) => phase.steps.length > 0),
    stepsDone: steps.filter((step) => step.done).length,
    stepsTotal: steps.length,
  };
}

export async function listTasks(home = mdlessHome()): Promise<Task[]> {
  const projects = await listProjects(home);
  const slugs = [...projects.map((p) => p.slug)];
  if (!slugs.includes(NO_PROJECT_SLUG)) slugs.push(NO_PROJECT_SLUG);
  const perProject = await Promise.all(
    slugs.map(async (projectSlug) => {
      const dir = tasksDir(projectSlug, home);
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
          return { ...parseTask(text, name), file, slug: basename(name, ".md"), project: projectSlug, updatedAt: info.mtimeMs };
        }),
      );
    }),
  );
  return perProject.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

export type TaskImage = AssetInput;

export type CreateTaskOptions = {
  images?: AssetInput[];
  home?: string;
  status?: Status;
  prompt?: string;
  source?: string;
  sourceId?: string;
  sourceUrl?: string;
  body?: string;
};

function shortHeadline(text: string): string {
  const first =
    text
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "Untitled task";
  return first.length > 72 ? `${first.slice(0, 71).trimEnd()}…` : first;
}

// Creates a task file in the project and returns its path.
export async function createTask(project: string, titleOrPrompt: string, homeOrOptions?: string | CreateTaskOptions): Promise<string> {
  const options = typeof homeOrOptions === "string" ? { home: homeOrOptions } : (homeOrOptions ?? {});
  const home = options.home ?? mdlessHome();
  const images = options.images ?? [];
  const status: Status = options.status ?? "backlog";
  const source = options.source ?? "manual";
  const dir = tasksDir(project, home);
  await mkdir(dir, { recursive: true });
  const existing = new Set(await readdir(dir).catch(() => [] as string[]));
  const headline = shortHeadline(titleOrPrompt);
  let slug = slugify(headline);
  for (let i = 2; existing.has(`${slug}.md`); i++) slug = `${slugify(headline)}-${i}`;
  const file = join(dir, `${slug}.md`);
  const today = new Date().toISOString().slice(0, 10);

  let imageBlock = "";
  if (images.length > 0) {
    const lines: string[] = [];
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      const stored = await saveAsset(img, home);
      const alt = img.name?.replace(/\.[^.]+$/, "").replace(/[\[\]]/g, "") || `Image ${i + 1}`;
      lines.push(`![${alt}](${stored.ref})`);
    }
    imageBlock = `\n${lines.join("\n")}\n`;
  }

  const fmLines = [`status: ${status}`, `source: ${source}`, `created: ${today}`];
  if (options.sourceId) fmLines.push(`sourceId: ${options.sourceId}`);
  if (options.sourceUrl) fmLines.push(`sourceUrl: ${options.sourceUrl}`);

  const contentBody =
    options.body !== undefined
      ? `\n# ${headline}\n${imageBlock}${options.body.trim() ? `\n${options.body.trim()}\n` : ""}`
      : (() => {
          const promptText = options.prompt?.trim();
          const requestBlock = promptText ? `\n> ${promptText.replace(/\r?\n/g, "\n> ")}\n` : "";
          return `\n# ${headline}\n${requestBlock}${imageBlock}\n## Phase 1\n\n- [ ] \n`;
        })();

  await writeFile(file, `---\n${fmLines.join("\n")}\n---\n${contentBody}`, { flag: "wx" });
  return file;
}

// Deletes a task file. Refuses anything that is not a ".md" file inside the
// projects folder of the mdless home. The repository is never touched.
export async function deleteTask(file: string, home = mdlessHome()): Promise<void> {
  const root = resolve(projectsDir(home));
  const target = resolve(file);
  if (!target.startsWith(root + sep) || !target.endsWith(".md")) throw new Error("Refused to delete a file outside the mdless plans");
  await rm(target, { force: true });
  await deleteThreads(target, home);
}

// Extracts relative Markdown image references (e.g. "assets/foo-1.png") from a plan.
export function extractPlanImages(content: string): Array<{ alt: string; path: string }> {
  const out: Array<{ alt: string; path: string }> = [];
  for (const match of content.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) {
    out.push({ alt: match[1] || "Image", path: match[2].trim() });
  }
  return out;
}

// Merges an agent-generated Markdown plan into an existing task file, preserving
// front matter metadata (source/created) and any pasted image references.
export function mergeGeneratedPlan(existingRaw: string, generatedMarkdown: string): string {
  const { data } = parseFrontMatter(existingRaw);
  const existingImages = extractPlanImages(existingRaw);

  let body = generatedMarkdown.trim();
  const fenced = body.match(/^```(?:markdown|md)?\r?\n([\s\S]*?)\r?\n```$/i);
  if (fenced) body = fenced[1].trim();
  body = parseFrontMatter(body).body.trim();

  if (!/^#\s+/m.test(body)) {
    const fallbackTitle = sanitizePlanTitle(parseTask(existingRaw).title) ?? parseTask(existingRaw).title;
    body = `# ${fallbackTitle}\n\n${body}`;
  } else {
    body = body.replace(/^#\s+(.+)$/m, (_m, rawTitle: string) => `# ${sanitizePlanTitle(rawTitle) ?? rawTitle.trim()}`);
  }

  const missingImages = existingImages.filter((img) => !body.includes(`(${img.path})`));
  if (missingImages.length > 0) {
    const lines = missingImages.map((img) => `![${img.alt}](${img.path})`).join("\n");
    const h1End = body.indexOf("\n");
    if (h1End === -1) body = `${body}\n\n${lines}`;
    else body = `${body.slice(0, h1End)}\n\n${lines}${body.slice(h1End)}`;
  }

  const nextStatus: Status =
    data.status && data.status !== "backlog" && (STATUSES as readonly string[]).includes(data.status)
      ? (data.status as Status)
      : "plan";
  const fmLines = [
    `status: ${nextStatus}`,
    `source: ${data.source || "manual"}`,
    `created: ${data.created || new Date().toISOString().slice(0, 10)}`,
  ];
  if (data.sourceId) fmLines.push(`sourceId: ${data.sourceId}`);
  if (data.sourceUrl) fmLines.push(`sourceUrl: ${data.sourceUrl}`);
  if (data.branch) fmLines.push(`branch: ${data.branch}`);
  if (data.worktree) fmLines.push(`worktree: ${data.worktree}`);
  if (data.pr) fmLines.push(`pr: ${data.pr}`);

  return `---\n${fmLines.join("\n")}\n---\n\n${body}\n`;
}

// Updates, inserts, or removes flat key-value fields in a task's YAML front matter.
export function updateTaskFrontMatter(content: string, patch: Record<string, string | null | undefined>): string {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const entries: Array<[string, string]> = [];
  if (match) {
    for (const line of match[1].split(/\r?\n/)) {
      const pair = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
      if (pair) entries.push([pair[1], pair[2].trim()]);
    }
  }
  const map = new Map<string, string>(entries);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null || v === "") map.delete(k);
    else map.set(k, v);
  }
  const fm = [...map.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
  const rest = match ? content.slice(match[0].length) : `\n\n${content}`;
  return `---\n${fm}\n---${rest}`;
}

// Cleans an LLM-generated task title: strips markdown prefixes (headings,
// bullets, numbering, bold, quotes, "Title:" labels), collapses whitespace,
// and truncates at a word boundary without chopping mid-word.
export function sanitizePlanTitle(raw: string, maxLength = 80): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  // Skip an introductory label line like "Title:" or "Aqui está o título:" if followed by the actual title.
  let line = lines[0];
  if (lines.length > 1 && /:\s*$/.test(line)) line = lines[1];

  // Repeatedly strip leading markdown / label noise (e.g. "# - **Title:** ...").
  let prev = "";
  while (line !== prev) {
    prev = line;
    line = line
      .replace(/^#+\s+/, "")
      .replace(/^[-*•–—]\s+/, "")
      .replace(/^\d+[.)]\s+/, "")
      .replace(/^\*{0,2}(?:title|t[ií]tulo|task|tarefa)\*{0,2}\s*:\s*\*{0,2}/i, "")
      .replace(/^(\*\*|__|[*_`"'“”‘’]+)(.+?)\1$/, "$2")
      .trim();
  }

  line = line
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.!?:;]+$/, "")
    .trim();

  if (!line) return null;
  if (line.length <= maxLength) return line;

  const slice = line.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace > maxLength * 0.5 ? slice.slice(0, lastSpace) : slice).trim();
}

// Updates (or inserts) the first "# " heading (title) in a task file.
export function updatePlanTitle(content: string, title: string): string {
  const clean = sanitizePlanTitle(title);
  if (!clean) return content;
  const { body } = parseFrontMatter(content);
  const offset = content.length - body.length;
  if (/^#\s+.+$/m.test(body)) {
    return content.slice(0, offset) + body.replace(/^#\s+.+$/m, `# ${clean}`);
  }
  return `${content.slice(0, offset)}# ${clean}\n\n${body.trimStart()}`;
}

// Updates (or inserts) the "status" field in a task's front matter.
export function updateTaskStatus(content: string, status: Status): string {
  return updateTaskFrontMatter(content, { status });
}

// Flips the Nth step checkbox (0-based) in a plan's Markdown body.
export function togglePlanStep(content: string, stepIndex: number): string {
  const { body } = parseFrontMatter(content);
  const offset = content.length - body.length;
  const lines = body.split(/\r?\n/);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
    if (!m) continue;
    if (seen === stepIndex) {
      lines[i] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}`;
      break;
    }
    seen++;
  }
  return content.slice(0, offset) + lines.join("\n");
}

// Resolves an image reference from a task file: either generic "asset://<key>"
// in ~/.mdless/assets/ or a legacy relative path inside the task's directory.
export function resolvePlanImagePath(taskFile: string, ref: string, home = mdlessHome()): string | null {
  if (ref.startsWith(ASSET_PROTOCOL)) return resolveAssetPath(ref, home);
  const base = resolve(dirname(taskFile));
  const target = resolve(base, ref);
  if (target !== base && !target.startsWith(base + sep)) return null;
  return target;
}

// Safely reads an asset referenced by a task (supports generic "asset://" refs
// and legacy relative paths inside the task's directory).
export async function readPlanAsset(
  taskFile: string,
  ref: string,
  home = mdlessHome(),
): Promise<{ mimeType: string; data: Uint8Array } | null> {
  if (ref.startsWith(ASSET_PROTOCOL)) {
    const asset = await readAsset(ref, home);
    return asset ? { mimeType: asset.mimeType, data: asset.data } : null;
  }
  const target = resolvePlanImagePath(taskFile, ref, home);
  if (!target) return null;
  try {
    const buf = await readFile(target);
    return { mimeType: mimeForExtension(target), data: new Uint8Array(buf) };
  } catch {
    return null;
  }
}
