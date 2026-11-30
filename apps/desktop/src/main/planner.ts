import {
  extractPlanImages,
  mergeGeneratedPlan,
  resolvePlanImagePath,
  runsDir,
  updatePlanFrontMatter,
  updatePlanTitle,
  worktreesDir,
} from "@mdless/core";
import { execFile, spawn } from "node:child_process";
import { access, appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type AgentLogEntry = {
  at: number;
  kind: "status" | "tool" | "text" | "error";
  text: string;
};

export type AgentRunStatus = {
  kind: "plan" | "build";
  status: "running" | "error";
  detail: string;
  startedAt: number;
};

type Listener = (snapshot: Record<string, AgentRunStatus>) => void;

const runs = new Map<string, AgentRunStatus>();
const listeners = new Set<Listener>();

function logFileFor(planFile: string): string {
  const projectSlug = basename(dirname(dirname(planFile)));
  const planSlug = basename(planFile, ".md");
  return join(runsDir(), projectSlug, `${planSlug}.jsonl`);
}

async function appendLog(planFile: string, entry: AgentLogEntry): Promise<void> {
  const file = logFileFor(planFile);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(entry) + "\n", "utf8");
}

export async function readAgentLog(planFile: string): Promise<AgentLogEntry[]> {
  try {
    const raw = await readFile(logFileFor(planFile), "utf8");
    const entries: AgentLogEntry[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line) as AgentLogEntry);
      } catch {
        // skip malformed line
      }
    }
    return entries.slice(-200);
  } catch {
    return [];
  }
}

function emit() {
  const snapshot = getPlanningSnapshot();
  for (const listener of listeners) listener(snapshot);
}

export function getPlanningSnapshot(): Record<string, AgentRunStatus> {
  return Object.fromEntries(runs.entries());
}

export function onPlanningChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function buildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.CLAUDECODE;
  const extra = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const current = (env.PATH ?? "").split(":").filter(Boolean);
  env.PATH = [...new Set([...extra, ...current])].join(":");
  return env;
}

function summarizeTool(name: string, input: Record<string, unknown> | undefined): string {
  if (name === "Read" && typeof input?.file_path === "string") {
    return `Reading ${basename(input.file_path)}…`;
  }
  if ((name === "Edit" || name === "Write" || name === "MultiEdit") && typeof input?.file_path === "string") {
    return `Editing ${basename(input.file_path)}…`;
  }
  if (name === "Bash" && typeof input?.command === "string") {
    const cmd = input.command.replace(/\s+/g, " ").trim();
    if (cmd.includes("gh pr create")) return "Opening pull request…";
    if (cmd.includes("git push")) return "Pushing branch…";
    if (cmd.includes("git commit")) return "Committing changes…";
    return `Running ${cmd.length > 36 ? cmd.slice(0, 35) + "…" : cmd}`;
  }
  if (name === "Glob") return "Scanning files…";
  if (name === "Grep") return "Searching codebase…";
  return `Using ${name}…`;
}

function runClaudeStream(params: {
  cwd: string;
  args: string[];
  planFile: string;
  kind: "plan" | "build";
  startedAt: number;
  writingDetail: string;
}): Promise<{ text: string; allText: string }> {
  const { cwd, args, planFile, kind, startedAt, writingDetail } = params;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("claude", args, {
      cwd,
      env: buildEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let buf = "";
    let stderr = "";
    let resultText = "";
    let lastAssistantText = "";
    const textChunks: string[] = [];

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      let evt: Record<string, any>;
      try {
        evt = JSON.parse(line);
      } catch {
        return;
      }
      if (evt.type === "assistant" && Array.isArray(evt.message?.content)) {
        const texts: string[] = [];
        for (const block of evt.message.content) {
          if (block.type === "tool_use") {
            const summary = summarizeTool(String(block.name ?? "tool"), block.input);
            void appendLog(planFile, { at: Date.now(), kind: "tool", text: summary });
            runs.set(planFile, { kind, status: "running", detail: summary, startedAt });
            emit();
          } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
            const trimmed = block.text.trim();
            texts.push(trimmed);
            textChunks.push(trimmed);
            const short = trimmed.split("\n")[0].slice(0, 140);
            void appendLog(planFile, { at: Date.now(), kind: "text", text: short });
            runs.set(planFile, { kind, status: "running", detail: writingDetail, startedAt });
            emit();
          }
        }
        if (texts.length > 0) lastAssistantText = texts.join("\n\n");
      } else if (evt.type === "user" && Array.isArray(evt.message?.content)) {
        for (const block of evt.message.content) {
          if (block.type === "tool_result") {
            const raw =
              typeof block.content === "string"
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map((c: any) => c.text ?? "").join("\n")
                  : "";
            if (raw) textChunks.push(raw);
          }
        }
      } else if (evt.type === "result") {
        if (typeof evt.result === "string" && evt.result.trim()) {
          resultText = evt.result.trim();
          textChunks.push(resultText);
        }
      }
    };

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        handleLine(line);
      }
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (err) => rejectPromise(new Error(`Failed to start claude: ${err.message}`)));
    child.on("exit", (code) => {
      if (buf.trim()) handleLine(buf);
      const text = resultText || lastAssistantText;
      if (code !== 0) {
        rejectPromise(new Error(stderr.trim() || `claude exited with code ${code}`));
        return;
      }
      resolvePromise({ text, allText: textChunks.join("\n") });
    });
  });
}

async function generateShortTitle(userPrompt: string): Promise<string | null> {
  const prompt = `Summarize this software task request into a crisp title of 3 to 4 words, in the same language as the request.
Output ONLY the title text — no quotes, no markdown, no punctuation at the end, no explanation.

Request:
${userPrompt}`;
  try {
    const { stdout } = await execFileAsync(
      "claude",
      ["-p", prompt, "--model", "haiku", "--tools", "", "--output-format", "text"],
      { env: buildEnv(), timeout: 25_000 },
    );
    const line = stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (!line) return null;
    return line.replace(/^#+\s*/, "").replace(/^["'`]|["'`]$/g, "").replace(/[.!?]+$/, "").trim().slice(0, 64) || null;
  } catch {
    return null;
  }
}

function buildPlannerPrompt(
  userPrompt: string,
  projectPath: string,
  imageAbsPaths: string[],
  isNoProject: boolean,
  shortTitle?: string | null,
): string {
  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached screenshots (inspect every one with the Read tool before writing the plan):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
      : "";

  const repoGuidance = isNoProject
    ? `This task is not tied to a specific repository (working directory is ${projectPath}). Inspect relevant files only if needed.`
    : `You are running inside the repository at ${projectPath}. Use Read, Glob, and Grep to inspect the actual codebase first so your plan names real files, symbols, and patterns. Do NOT modify any file.`;

  const titleRule = shortTitle
    ? `- Line 1 MUST be \`# ${shortTitle}\` (keep this exact short title).`
    : `- Line 1 MUST be a short, crisp \`# Title\` of 3 to 4 words written in the same language as the user's request.`;

  return `You are writing an implementation plan for mdless from a user's initial request.

${repoGuidance}

User request:
${userPrompt}
${imagesSection}
Output ONLY the Markdown plan body (no YAML front matter, no surrounding code fences, no preamble or commentary):
${titleRule}
- Follow with a concise 2–3 sentence summary of the goal and affected files.
- Organize the work into 1–3 \`## Phase N · <Short Name>\` headings, each with concrete, actionable \`- [ ] ...\` steps referencing real files/components where applicable.
- Keep it crisp, scannable, and directly executable by an engineer or coding agent.`;
}

export async function runPlanner(params: {
  planFile: string;
  projectPath: string;
  prompt: string;
  isNoProject?: boolean;
}): Promise<void> {
  const { planFile, projectPath, prompt, isNoProject = false } = params;
  if (runs.get(planFile)?.status === "running") return;
  const startedAt = Date.now();
  await appendLog(planFile, { at: startedAt, kind: "status", text: "Naming task with Haiku…" });
  runs.set(planFile, { kind: "plan", status: "running", detail: "Naming task…", startedAt });
  emit();

  try {
    // Step 1: fast Haiku call to generate a crisp 3–4 word title right away.
    const shortTitle = await generateShortTitle(prompt);
    if (shortTitle) {
      const currentRaw = await readFile(planFile, "utf8");
      await writeFile(planFile, updatePlanTitle(currentRaw, shortTitle), "utf8");
      await appendLog(planFile, { at: Date.now(), kind: "status", text: `Title set: ${shortTitle}` });
    }

    // Step 2: full read-only codebase inspection + implementation plan.
    runs.set(planFile, { kind: "plan", status: "running", detail: "Reading codebase…", startedAt });
    emit();

    const existingRaw = await readFile(planFile, "utf8");
    const imageAbsPaths = extractPlanImages(existingRaw)
      .map((img) => img.path)
      .filter((p) => !/^https?:\/\//i.test(p))
      .map((p) => resolvePlanImagePath(planFile, p))
      .filter((p): p is string => p !== null);

    const fullPrompt = buildPlannerPrompt(prompt, projectPath, imageAbsPaths, isNoProject, shortTitle);

    const { text } = await runClaudeStream({
      cwd: projectPath,
      args: [
        "-p",
        fullPrompt,
        "--tools",
        "Read,Glob,Grep",
        "--dangerously-skip-permissions",
        "--verbose",
        "--output-format",
        "stream-json",
      ],
      planFile,
      kind: "plan",
      startedAt,
      writingDetail: "Writing plan…",
    });

    if (!text.trim()) throw new Error("Agent returned an empty plan.");

    const latestRaw = await readFile(planFile, "utf8");
    const merged = mergeGeneratedPlan(latestRaw, text);
    await writeFile(planFile, merged, "utf8");
    await appendLog(planFile, { at: Date.now(), kind: "status", text: "Plan ready" });
    runs.delete(planFile);
    emit();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(planFile, { at: Date.now(), kind: "error", text: message });
    runs.set(planFile, { kind: "plan", status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, env: buildEnv() });
  return stdout.trim();
}

async function ensureWorktree(projectPath: string, projectSlug: string, planSlug: string): Promise<{ branch: string; worktreePath: string }> {
  const branch = `mdless/${planSlug}`;
  const worktreePath = join(worktreesDir(), projectSlug, planSlug);

  try {
    await access(worktreePath);
    return { branch, worktreePath };
  } catch {
    // Not created yet.
  }

  await mkdir(join(worktreesDir(), projectSlug), { recursive: true });
  await git(projectPath, ["fetch", "origin", "--prune"]).catch(() => "");

  let baseRef = "HEAD";
  try {
    baseRef = await git(projectPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  } catch {
    baseRef = "HEAD";
  }

  let branchExists = false;
  try {
    await git(projectPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    branchExists = true;
  } catch {
    branchExists = false;
  }

  if (branchExists) {
    await git(projectPath, ["worktree", "add", worktreePath, branch]);
  } else {
    await git(projectPath, ["worktree", "add", "-b", branch, worktreePath, baseRef]);
  }

  return { branch, worktreePath };
}

function extractPrUrl(text: string): string | null {
  const match = text.match(/https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+/);
  return match ? match[0] : null;
}

async function detectBranchPrUrl(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("gh", ["pr", "view", "--json", "url", "-q", ".url"], {
      cwd,
      env: buildEnv(),
    });
    return extractPrUrl(stdout.trim());
  } catch {
    return null;
  }
}

function buildExecutionPrompt(params: {
  planFile: string;
  planContent: string;
  imageAbsPaths: string[];
  worktreePath: string;
  branch: string | null;
  isNoProject: boolean;
}): string {
  const { planFile, planContent, imageAbsPaths, worktreePath, branch, isNoProject } = params;
  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached reference screenshots (inspect with Read before making UI changes):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
      : "";

  const shipSection = isNoProject
    ? `Complete the task cleanly in ${worktreePath}, verify your results, and mark completed steps as \`- [x]\` in ${planFile}.`
    : `You are working inside an isolated git worktree at ${worktreePath} on branch \`${branch}\`.
- Implement every phase and step in the plan cleanly.
- If dependencies are missing in this fresh worktree, install them first (e.g. \`bun install\` / \`npm install\`).
- As you finish each step, update ${planFile} to check off \`- [x]\` so the builder sees live progress in mdless.
- Run the repository's typecheck, tests, and build checks and fix any failures before finishing.
- Commit your work cleanly on \`${branch}\`, push it (\`git push -u origin ${branch}\`), and open a Pull Request by default using \`gh pr create\` with a clear title and summary.
- Do NOT merge the PR. End your final message with the PR URL.`;

  return `## You are running autonomously in mdless

No human is watching this session. Maximize autonomy:
- Never stop to ask questions or wait for approval. Pick reasonable defaults and complete the task end-to-end.
- Plan file on disk: ${planFile}

${shipSection}
${imagesSection}
## Implementation plan

${planContent}`;
}

export async function runBuilder(params: {
  planFile: string;
  projectSlug: string;
  projectPath: string;
  planSlug: string;
  isNoProject?: boolean;
}): Promise<void> {
  const { planFile, projectSlug, projectPath, planSlug, isNoProject = false } = params;
  if (runs.get(planFile)?.status === "running") return;
  const startedAt = Date.now();
  await appendLog(planFile, {
    at: startedAt,
    kind: "status",
    text: isNoProject ? "Started build agent in ~/" : "Preparing isolated worktree…",
  });
  runs.set(planFile, {
    kind: "build",
    status: "running",
    detail: isNoProject ? "Starting agent…" : "Preparing worktree…",
    startedAt,
  });
  emit();

  try {
    let cwd = projectPath;
    let branch: string | null = null;
    let worktreePath: string | null = null;

    if (!isNoProject) {
      const wt = await ensureWorktree(projectPath, projectSlug, planSlug);
      branch = wt.branch;
      worktreePath = wt.worktreePath;
      cwd = wt.worktreePath;
      await appendLog(planFile, { at: Date.now(), kind: "status", text: `Worktree ready on branch ${branch}` });
    }

    const initialRaw = await readFile(planFile, "utf8");
    const updatedRaw = updatePlanFrontMatter(initialRaw, {
      status: "build",
      branch,
      worktree: worktreePath,
    });
    await writeFile(planFile, updatedRaw, "utf8");

    const imageAbsPaths = extractPlanImages(updatedRaw)
      .map((img) => img.path)
      .filter((p) => !/^https?:\/\//i.test(p))
      .map((p) => resolvePlanImagePath(planFile, p))
      .filter((p): p is string => p !== null);

    runs.set(planFile, { kind: "build", status: "running", detail: "Starting build agent…", startedAt });
    emit();

    const prompt = buildExecutionPrompt({
      planFile,
      planContent: updatedRaw,
      imageAbsPaths,
      worktreePath: cwd,
      branch,
      isNoProject,
    });

    const { allText } = await runClaudeStream({
      cwd,
      args: ["-p", prompt, "--dangerously-skip-permissions", "--verbose", "--output-format", "stream-json"],
      planFile,
      kind: "build",
      startedAt,
      writingDetail: "Building…",
    });

    const prUrl = isNoProject ? null : (extractPrUrl(allText) ?? (await detectBranchPrUrl(cwd)));
    const latestRaw = await readFile(planFile, "utf8");
    const finalRaw = updatePlanFrontMatter(latestRaw, {
      status: isNoProject ? "done" : "review",
      pr: prUrl,
    });
    await writeFile(planFile, finalRaw, "utf8");
    await appendLog(planFile, {
      at: Date.now(),
      kind: "status",
      text: prUrl ? `Build finished · PR opened: ${prUrl}` : "Build finished",
    });

    runs.delete(planFile);
    emit();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(planFile, { at: Date.now(), kind: "error", text: message });
    runs.set(planFile, { kind: "build", status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  }
}
