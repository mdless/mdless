import {
  claudeCommand,
  extractPlanImages,
  inlineEvidenceImages,
  latestThread,
  mergeGeneratedPlan,
  parseFrontMatter,
  resolveDefaultBranch,
  resolvePlanImagePath,
  runsDir,
  sanitizePlanTitle,
  saveThread,
  syncLocalDefaultBranch,
  updateTaskFrontMatter,
  updatePlanTitle,
  worktreesDir,
} from "@mdless/core";
import { query, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { access, appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { MAX_RESULT_CHARS, describeToolInput, toolResultText, truncateText } from "./agent-log";

const execFileAsync = promisify(execFile);

// One line of ~/.mdless/runs/<project>/<task>.jsonl. Same as in shared/api.ts.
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

export type AgentRunStatus = {
  kind: "plan" | "build" | "merge";
  status: "running" | "error";
  detail: string;
  startedAt: number;
  // The agent is revising the plan after a comment on one of its lines.
  revising?: boolean;
};

type Listener = (snapshot: Record<string, AgentRunStatus>) => void;

const runs = new Map<string, AgentRunStatus>();
const listeners = new Set<Listener>();

// One per active run. Lets stopRun kill the agent, lets sendToRun add a
// message to its session, and tells the run to stop writing to the task file,
// the log and the status.
type RunControl = {
  abort: AbortController | null;
  send: ((text: string) => boolean) | null;
  stopped: boolean;
};
const controls = new Map<string, RunControl>();

class RunStopped extends Error {}

function startControl(taskFile: string): RunControl {
  const control: RunControl = { abort: null, send: null, stopped: false };
  controls.set(taskFile, control);
  return control;
}

function checkStopped(control: RunControl) {
  if (control.stopped) throw new RunStopped("Run stopped");
}

function endControl(taskFile: string, control: RunControl) {
  if (controls.get(taskFile) === control) controls.delete(taskFile);
}

// Stops every agent still running, eg when the app quits, and notes why in the
// log of each task. Sync, so it finishes before the process exits. The task
// keeps its status, so the app shows it as stopped on the next start.
export function interruptAllRuns(reason: string): void {
  for (const [taskFile, control] of controls) {
    control.stopped = true;
    control.abort?.abort();
    try {
      const file = logFileFor(taskFile);
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify({ at: Date.now(), kind: "error", text: reason } satisfies AgentLogEntry) + "\n", "utf8");
    } catch {
      // The log is best effort.
    }
  }
  controls.clear();
  runs.clear();
  emit();
}

// Stops the agent working on a task, if any, and clears its status.
export function stopRun(taskFile: string): void {
  const control = controls.get(taskFile);
  if (control) {
    control.stopped = true;
    control.abort?.abort();
    controls.delete(taskFile);
  }
  if (runs.delete(taskFile) || control) emit();
}

// Sends one more user message to the agent working on a task, while its
// session is alive. Returns false when no agent is listening.
export function sendToRun(taskFile: string, text: string): boolean {
  const control = controls.get(taskFile);
  if (!control?.send || control.stopped || !text.trim()) return false;
  return control.send(text);
}

export async function deleteAgentLog(taskFile: string): Promise<void> {
  await rm(logFileFor(taskFile), { force: true });
}

function logFileFor(taskFile: string): string {
  const projectSlug = basename(dirname(dirname(taskFile)));
  const taskSlug = basename(taskFile, ".md");
  return join(runsDir(), projectSlug, `${taskSlug}.jsonl`);
}

// Appends run one after the other per log file, so a tool result never lands
// before its call, even when the events come in fast.
const logQueues = new Map<string, Promise<void>>();

function appendLog(taskFile: string, entry: AgentLogEntry): Promise<void> {
  const file = logFileFor(taskFile);
  const write = async () => {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, JSON.stringify(entry) + "\n", "utf8");
  };
  const next = (logQueues.get(file) ?? Promise.resolve()).then(write, write);
  logQueues.set(file, next);
  void next.finally(() => {
    if (logQueues.get(file) === next) logQueues.delete(file);
  });
  return next;
}

export async function readAgentLog(taskFile: string): Promise<AgentLogEntry[]> {
  try {
    const raw = await readFile(logFileFor(taskFile), "utf8");
    const entries: AgentLogEntry[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line) as AgentLogEntry);
      } catch {
        // skip malformed line
      }
    }
    return entries.slice(-500);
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

const EXPLORE_PHRASES = ["Looking around…", "Exploring the project…", "Studying the details…", "Connecting the dots…"];
const CRAFT_PHRASES = ["Crafting the changes…", "Building it out…", "Shaping the details…", "Bringing it to life…"];
const CHECK_PHRASES = ["Double-checking everything…", "Making sure it all works…", "Running a quick sanity check…"];
const GENERAL_PHRASES = ["Working its magic…", "Piecing things together…", "Making progress…"];

function pickPhrase(list: string[], step: number): string {
  return list[step % list.length];
}

function summarizeTool(name: string, input: Record<string, unknown> | undefined, step: number): string {
  if (name === "Read" || name === "Glob" || name === "Grep") {
    return pickPhrase(EXPLORE_PHRASES, step);
  }
  if (name === "Edit" || name === "Write" || name === "MultiEdit") {
    return pickPhrase(CRAFT_PHRASES, step);
  }
  if (name === "Bash" && typeof input?.command === "string") {
    const cmd = input.command.toLowerCase();
    if (cmd.includes("mdless evidence") || cmd.includes("cli@latest evidence")) return "Capturing evidence…";
    if (cmd.includes("gh pr merge")) return "Merging it in…";
    if (cmd.includes("gh pr checks")) return "Checking the green lights…";
    if (cmd.includes("gh pr create")) return "Opening for review…";
    if (cmd.includes("gh pr edit")) return "Updating the PR…";
    if (cmd.includes("git rebase") || cmd.includes("git merge")) return "Bringing everything up to date…";
    if (cmd.includes("git push")) return "Sending changes up…";
    if (cmd.includes("git commit")) return "Saving the work…";
    if (cmd.includes("install")) return "Setting up the workspace…";
    if (cmd.includes("test") || cmd.includes("typecheck") || cmd.includes("lint")) return pickPhrase(CHECK_PHRASES, step);
    if (cmd.includes("build")) return "Putting it all together…";
    return pickPhrase(GENERAL_PHRASES, step);
  }
  return pickPhrase(GENERAL_PHRASES, step);
}

type StreamResult = { text: string; allText: string; sessionId: string | null };

function userMessage(text: string): SDKUserMessage {
  return { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
}

// The user messages of a run: the first prompt, then what sendToRun adds. The
// Agent SDK reads it as streaming input, so the session stays open until close().
class MessageQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  closed = false;

  push(text: string): boolean {
    if (this.closed) return false;
    this.items.push(userMessage(text));
    this.wake?.();
    return true;
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      const next = this.items.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => (this.wake = resolve));
      this.wake = null;
    }
  }
}

// After a turn that got a message from sendToRun, how long to wait for the
// agent to start its next turn before the run ends.
const NEXT_TURN_GRACE_MS = 5_000;

// Runs Claude Code through the Agent SDK, with streaming input: the session
// stays open while the agent works, so sendToRun can add messages to it. The
// run ends at the first result that no new message follows.
function runClaudeStream(params: {
  cwd: string;
  prompt: string;
  // The only tools the agent may use. All of them when left out.
  tools?: string[];
  // A session to resume.
  resume?: string;
  taskFile: string;
  kind: "plan" | "build" | "merge";
  startedAt: number;
  writingDetail: string;
  control: RunControl;
  // Called as soon as the agent tells its session id, so it is saved even if
  // the app stops before the end.
  onSession?: (sessionId: string) => void;
}): Promise<StreamResult> {
  const { cwd, prompt, tools, resume, taskFile, kind, startedAt, writingDetail, control, onSession } = params;
  return (async () => {
    let stderr = "";
    let resultText = "";
    let lastAssistantText = "";
    let toolStep = 0;
    let sessionId: string | null = null;
    let resultError = "";
    const textChunks: string[] = [];

    const input = new MessageQueue();
    let sentThisTurn = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const clearGrace = () => {
      if (graceTimer) clearTimeout(graceTimer);
      graceTimer = null;
    };
    input.push(prompt);
    control.abort = new AbortController();
    control.send = (text) => {
      if (!input.push(text)) return false;
      sentThisTurn = true;
      clearGrace();
      return true;
    };

    const handleEvent = (evt: Record<string, any>) => {
      if (control.stopped) return;
      if (typeof evt.session_id === "string" && evt.session_id && evt.session_id !== sessionId) {
        sessionId = evt.session_id;
        onSession?.(sessionId);
      }
      if (evt.type === "assistant" && Array.isArray(evt.message?.content)) {
        const texts: string[] = [];
        for (const block of evt.message.content) {
          if (block.type === "tool_use") {
            const name = String(block.name ?? "tool");
            // The friendly phrase is the status; the log keeps the real call.
            const summary = summarizeTool(name, block.input, toolStep++);
            void appendLog(taskFile, {
              at: Date.now(),
              kind: "tool",
              text: summary,
              id: typeof block.id === "string" ? block.id : undefined,
              tool: name,
              input: describeToolInput(name, block.input, cwd),
            });
            runs.set(taskFile, { ...runs.get(taskFile), kind, status: "running", detail: summary, startedAt });
            emit();
          } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
            const trimmed = block.text.trim();
            texts.push(trimmed);
            textChunks.push(trimmed);
            void appendLog(taskFile, { at: Date.now(), kind: "text", text: trimmed });
            runs.set(taskFile, { ...runs.get(taskFile), kind, status: "running", detail: writingDetail, startedAt });
            emit();
          }
        }
        if (texts.length > 0) lastAssistantText = texts.join("\n\n");
      } else if (evt.type === "user" && Array.isArray(evt.message?.content)) {
        for (const block of evt.message.content) {
          if (block.type === "tool_result") {
            const raw = toolResultText(block.content);
            if (raw) textChunks.push(raw);
            void appendLog(taskFile, {
              at: Date.now(),
              kind: "tool_result",
              text: truncateText(raw.trim(), MAX_RESULT_CHARS),
              id: typeof block.tool_use_id === "string" ? block.tool_use_id : undefined,
              isError: block.is_error === true || undefined,
            });
          }
        }
      } else if (evt.type === "result") {
        if (evt.is_error) {
          const errors = Array.isArray(evt.errors) ? evt.errors.map(String) : [];
          resultError = errors.join("; ") || (typeof evt.result === "string" ? evt.result.trim() : "") || "The agent stopped with an error";
        }
        if (typeof evt.result === "string" && evt.result.trim()) {
          resultText = evt.result.trim();
          textChunks.push(resultText);
          // Usually the agent's last message again; log it only when new.
          if (!evt.is_error && resultText !== lastAssistantText.trim()) {
            void appendLog(taskFile, { at: Date.now(), kind: "text", text: resultText });
          }
        }
      }
    };

    const options: Options = {
      cwd,
      env: buildEnv(),
      pathToClaudeCodeExecutable: claudeCommand(),
      abortController: control.abort,
      // The same prompt and settings as `claude -p`.
      systemPrompt: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"],
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      ...(tools ? { tools } : {}),
      ...(resume ? { resume } : {}),
      stderr: (chunk) => {
        stderr += chunk;
      },
    };

    try {
      for await (const message of query({ prompt: input, options })) {
        clearGrace();
        handleEvent(message as Record<string, any>);
        if (message.type !== "result") continue;
        if (!sentThisTurn) input.close();
        else {
          sentThisTurn = false;
          graceTimer = setTimeout(() => input.close(), NEXT_TURN_GRACE_MS);
        }
      }
    } catch (err) {
      if (control.stopped) throw new RunStopped("Run stopped");
      const detail = [stderr.trim(), resultError].filter(Boolean).join("\n");
      throw new Error(detail || `Failed to run claude: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearGrace();
      input.close();
      control.send = null;
      control.abort = null;
    }
    if (control.stopped) throw new RunStopped("Run stopped");
    // An error the run does not fail on (eg too many turns): log it anyway.
    if (resultError) void appendLog(taskFile, { at: Date.now(), kind: "error", text: resultError });
    return { text: resultText || lastAssistantText, allText: textChunks.join("\n"), sessionId };
  })();
}

export async function generateShortTitle(userPrompt: string, imageAbsPaths: string[] = []): Promise<string | null> {
  const hasImages = imageAbsPaths.length > 0;
  const systemPrompt = [
    "You are a task title generator. Never execute, answer, or ask clarifying questions about the user's request.",
    hasImages
      ? "First use the Read tool to inspect EVERY attached image path, then combine what you see in the images with the text inside <task> to write a concise title."
      : "Your ONLY job is to summarize the text inside <task> into a concise title.",
    "Rules:",
    "- Write EXACTLY 5 or 6 words (count carefully, never more than 6 words).",
    "- Use the same language as the request.",
    "- Always start with an action verb in the infinitive/imperative (e.g. 'Permitir scroll na view do plano', 'Add dark mode theme switcher').",
    "- Never complain about missing context or ask questions. Always output a short actionable title.",
    "- Output ONLY the plain title text: no bullets, no quotes, no markdown, no bold, no prefixes, no trailing period.",
  ].join("\n");

  const imagesSection = hasImages
    ? `\n\nAttached images (inspect EVERY ONE with Read before writing the title):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}`
    : "";

  const wrappedPrompt = `Generate ONLY the 5-6 word title for the task below. Do NOT execute the task or ask questions.\n\n<task>\n${userPrompt}\n</task>${imagesSection}`;

  const args = [
    "-p",
    wrappedPrompt,
    "--model",
    "haiku",
    "--tools",
    hasImages ? "Read" : "",
    ...(hasImages ? ["--dangerously-skip-permissions"] : []),
    "--strict-mcp-config",
    "--mcp-config",
    '{"mcpServers":{}}',
    "--setting-sources",
    "",
    "--no-session-persistence",
    "--system-prompt",
    systemPrompt,
    "--output-format",
    "text",
  ];

  try {
    const { stdout } = await execFileAsync(claudeCommand(), args, {
      env: buildEnv(),
      timeout: hasImages ? 40_000 : 25_000,
    });
    return sanitizePlanTitle(stdout);
  } catch {
    return null;
  }
}

export async function regeneratePlanTitle(taskFile: string): Promise<string | null> {
  const existingRaw = await readFile(taskFile, "utf8");
  const { body } = parseFrontMatter(existingRaw);
  // Strip the old H1 so Haiku isn't biased by a bad previous title.
  const withoutHeading = body.replace(/^#\s+.*$/m, "").trim();
  const contextText = withoutHeading || body.trim();
  const imageAbsPaths = extractPlanImages(existingRaw)
    .map((img) => img.path)
    .filter((p) => !/^https?:\/\//i.test(p))
    .map((p) => resolvePlanImagePath(taskFile, p))
    .filter((p): p is string => p !== null);

  const ownedStatus = !runs.has(taskFile);
  if (ownedStatus) {
    runs.set(taskFile, { kind: "plan", status: "running", detail: "Picking a title…", startedAt: Date.now() });
    emit();
  }

  try {
    const nextTitle = await generateShortTitle(contextText, imageAbsPaths);
    if (nextTitle) {
      // Re-read before writing so live checkbox updates from an active build aren't lost.
      const latestRaw = await readFile(taskFile, "utf8");
      await writeFile(taskFile, updatePlanTitle(latestRaw, nextTitle), "utf8");
      await appendLog(taskFile, { at: Date.now(), kind: "status", text: `Titled: ${nextTitle}` });
    }
    return nextTitle;
  } finally {
    if (ownedStatus && runs.get(taskFile)?.detail === "Picking a title…") {
      runs.delete(taskFile);
      emit();
    }
  }
}

function buildPlannerPrompt(
  userPrompt: string,
  projectPath: string,
  imageAbsPaths: string[],
  isNoProject: boolean,
): string {
  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached screenshots (inspect every one with the Read tool before writing the title and plan):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
      : "";

  const repoGuidance = isNoProject
    ? `This task is not tied to a specific repository (working directory is ${projectPath}). Inspect relevant files only if needed.`
    : `You are running inside the repository at ${projectPath}. Use Read, Glob, and Grep to inspect the actual codebase first so your plan names real files, symbols, and patterns. Do NOT modify any file.`;

  return `You are writing an implementation plan for mdless from a user's initial request.

${repoGuidance}

User request:
${userPrompt}
${imagesSection}
Output ONLY the Markdown plan body (no YAML front matter, no surrounding code fences, no preamble or commentary):
- Line 1 MUST be \`# <Title>\` written AFTER reading both the user request and every attached screenshot: EXACTLY 5 or 6 words starting with an action verb in the same language as the user's request (plain text, no bold, no quotes, no trailing period).
- Follow with a concise 2–3 sentence summary of the goal and affected files.
- Organize the work into 1–3 \`## Phase N · <Short Name>\` headings, each with concrete, actionable \`- [ ] ...\` steps referencing real files/components where applicable.
- Keep it crisp, scannable, and directly executable by an engineer or coding agent.`;
}

// The planner and the reviser read the code but never change it.
const READ_ONLY_TOOLS = ["Read", "Glob", "Grep"];

export async function runPlanner(params: {
  taskFile: string;
  projectPath: string;
  prompt: string;
  isNoProject?: boolean;
}): Promise<void> {
  const { taskFile, projectPath, prompt, isNoProject = false } = params;
  if (runs.get(taskFile)?.status === "running") return;
  const control = startControl(taskFile);
  const startedAt = Date.now();
  // Mark running synchronously before any await so concurrent sync reconciliation
  // sees the active planner run immediately.
  runs.set(taskFile, { kind: "plan", status: "running", detail: "Picking a title…", startedAt });
  emit();
  await appendLog(taskFile, { at: startedAt, kind: "status", text: "Picking a short title…" });

  try {
    const existingRaw = await readFile(taskFile, "utf8");
    const imageAbsPaths = extractPlanImages(existingRaw)
      .map((img) => img.path)
      .filter((p) => !/^https?:\/\//i.test(p))
      .map((p) => resolvePlanImagePath(taskFile, p))
      .filter((p): p is string => p !== null);

    // Step 1: fast Haiku call reading both the text and any attached images for a 5–6 word title.
    const shortTitle = await generateShortTitle(prompt, imageAbsPaths);
    checkStopped(control);
    if (shortTitle) {
      const currentRaw = await readFile(taskFile, "utf8");
      await writeFile(taskFile, updatePlanTitle(currentRaw, shortTitle), "utf8");
      await appendLog(taskFile, { at: Date.now(), kind: "status", text: `Titled: ${shortTitle}` });
    }

    // Step 2: full read-only codebase + image inspection and implementation plan.
    runs.set(taskFile, { kind: "plan", status: "running", detail: "Exploring the project…", startedAt });
    emit();

    const fullPrompt = buildPlannerPrompt(prompt, projectPath, imageAbsPaths, isNoProject);

    const { text, sessionId } = await runClaudeStream({
      cwd: projectPath,
      prompt: fullPrompt,
      tools: READ_ONLY_TOOLS,
      taskFile,
      kind: "plan",
      startedAt,
      writingDetail: "Sketching out the plan…",
      control,
    });
    checkStopped(control);

    if (!text.trim()) throw new Error("Agent returned an empty plan.");

    const latestRaw = await readFile(taskFile, "utf8");
    const merged = mergeGeneratedPlan(latestRaw, text);
    await writeFile(taskFile, merged, "utf8");
    // Keep the session, so comments on the plan can resume it with its context.
    if (sessionId) await saveThread(taskFile, { id: sessionId, agent: "claude", kind: "plan", cwd: projectPath }).catch(() => {});
    await appendLog(taskFile, { at: Date.now(), kind: "status", text: "Plan ready" });
    runs.delete(taskFile);
    emit();
  } catch (err) {
    if (control.stopped) return;
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(taskFile, { at: Date.now(), kind: "error", text: message });
    runs.set(taskFile, { kind: "plan", status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  } finally {
    endControl(taskFile, control);
  }
}

export type LineComment = {
  // 1-based line number in the plan body (the file without its front matter).
  lineNumber: number;
  // The Markdown of that line, as written in the plan.
  line: string;
  comment: string;
};

const PLAN_FORMAT = `Output ONLY the full revised Markdown plan body (no YAML front matter, no surrounding code fences, no preamble or commentary):
- Line 1 MUST be \`# <Title>\`: EXACTLY 5 or 6 words starting with an action verb, in the language of the plan.
- Follow with a concise 2–3 sentence summary of the goal and affected files.
- Organize the work into 1–3 \`## Phase N · <Short Name>\` headings, each with concrete, actionable \`- [ ] ...\` steps.
- Keep every part of the plan the comment does not ask to change.`;

function buildRevisionPrompt(params: {
  body: string;
  comment: LineComment;
  resumed: boolean;
  projectPath: string;
  isNoProject: boolean;
}): string {
  const { body, comment, resumed, projectPath, isNoProject } = params;
  const quoted = comment.line
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  const intro = resumed
    ? "The user read the plan you wrote and left a comment on one of its lines."
    : `You are revising an implementation plan for mdless. ${
        isNoProject
          ? `This task is not tied to a specific repository (working directory is ${projectPath}). Inspect relevant files only if needed.`
          : `You are running inside the repository at ${projectPath}. Use Read, Glob, and Grep to inspect the codebase when the comment needs it.`
      }\n\nThe user read the plan below and left a comment on one of its lines.`;
  return `${intro} Do NOT modify any file.

Comment on line ${comment.lineNumber} of the plan:
${quoted}

${comment.comment.trim()}

The current plan (it may have been edited since it was written):
<plan>
${body.trimEnd()}
</plan>

Revise the plan to address the comment.

${PLAN_FORMAT}`;
}

// The text of a Markdown line, without its heading, bullet or checkbox marker.
function plainLine(line: string): string {
  return line.trim().replace(/^(#{1,6}\s+|[-*]\s+(\[[ xX]\]\s*)?)/, "");
}

// Sends a comment on one line of a plan to the agent. It resumes the session
// that wrote the plan, so the agent keeps its context. With no session (older
// tasks) or one Claude cannot find, it starts a new one with the plan as context.
export async function runReviser(params: {
  taskFile: string;
  projectPath: string;
  isNoProject?: boolean;
  comment: LineComment;
}): Promise<void> {
  const { taskFile, projectPath, isNoProject = false, comment } = params;
  if (runs.get(taskFile)?.status === "running") throw new Error("An agent is already working on this task.");
  const control = startControl(taskFile);
  const startedAt = Date.now();
  runs.set(taskFile, { kind: "plan", status: "running", detail: "Revising the plan…", startedAt, revising: true });
  emit();
  await appendLog(taskFile, {
    at: startedAt,
    kind: "comment",
    text: `Comment on “${plainLine(comment.line)}”: ${comment.comment.trim()}`,
  });

  const stream = (cwd: string, prompt: string, resume?: string) =>
    runClaudeStream({
      cwd,
      prompt,
      tools: READ_ONLY_TOOLS,
      resume,
      taskFile,
      kind: "plan",
      startedAt,
      writingDetail: "Revising the plan…",
      control,
    });

  try {
    const { body } = parseFrontMatter(await readFile(taskFile, "utf8"));
    const thread = await latestThread(taskFile, { kind: "plan" });
    let result: StreamResult | null = null;
    let cwd = projectPath;

    if (thread) {
      if (await exists(thread.cwd)) {
        try {
          const prompt = buildRevisionPrompt({ body, comment, resumed: true, projectPath, isNoProject });
          result = await stream(thread.cwd, prompt, thread.id);
          cwd = thread.cwd;
        } catch (err) {
          // Only a lost session starts over. Other errors keep the thread.
          if (control.stopped || !isLostSession(err)) throw err;
          await appendLog(taskFile, {
            at: Date.now(),
            kind: "status",
            text: "The planning session is gone, starting a new one",
          });
        }
      }
    }
    checkStopped(control);

    if (!result) {
      runs.set(taskFile, { kind: "plan", status: "running", detail: "Revising the plan…", startedAt, revising: true });
      emit();
      const prompt = buildRevisionPrompt({ body, comment, resumed: false, projectPath, isNoProject });
      result = await stream(projectPath, prompt);
    }
    checkStopped(control);

    if (!result.text.trim()) throw new Error("Agent returned an empty plan.");
    const latestRaw = await readFile(taskFile, "utf8");
    await writeFile(taskFile, mergeGeneratedPlan(latestRaw, result.text), "utf8");
    if (result.sessionId) {
      await saveThread(taskFile, { id: result.sessionId, agent: "claude", kind: "plan", cwd }, { previousId: thread?.id }).catch(() => {});
    }
    await appendLog(taskFile, { at: Date.now(), kind: "status", text: "Plan revised" });
    runs.delete(taskFile);
    emit();
  } catch (err) {
    if (control.stopped) return;
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(taskFile, { at: Date.now(), kind: "error", text: message });
    runs.set(taskFile, { kind: "plan", status: "error", detail: message.slice(0, 160), startedAt, revising: true });
    emit();
  } finally {
    endControl(taskFile, control);
  }
}

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

// Claude answers this when it cannot find the session to resume.
function isLostSession(err: unknown): boolean {
  return /No conversation found/i.test(err instanceof Error ? err.message : String(err));
}

// Runs a build or merge agent and saves its session as a thread of the task
// as soon as it starts. With `resumePrompt`, it first continues the latest
// thread of that kind. With no thread, or one Claude cannot find, it starts a
// new session with `prompt`.
async function runAgentSession(params: {
  taskFile: string;
  kind: "build" | "merge";
  cwd: string;
  prompt: string;
  resumePrompt?: string;
  startedAt: number;
  writingDetail: string;
  control: RunControl;
}): Promise<StreamResult> {
  const { taskFile, kind, cwd, prompt, resumePrompt, startedAt, writingDetail, control } = params;
  const stream = (dir: string, text: string, resume?: string) =>
    runClaudeStream({
      cwd: dir,
      prompt: text,
      resume,
      taskFile,
      kind,
      startedAt,
      writingDetail,
      control,
      onSession: (id) =>
        void saveThread(taskFile, { id, agent: "claude", kind, cwd: dir }, { previousId: resume }).catch(() => {}),
    });

  if (resumePrompt) {
    const thread = await latestThread(taskFile, { kind });
    if (thread && (await exists(thread.cwd))) {
      try {
        return await stream(thread.cwd, resumePrompt, thread.id);
      } catch (err) {
        if (control.stopped || !isLostSession(err)) throw err;
      }
    }
    checkStopped(control);
    await appendLog(taskFile, { at: Date.now(), kind: "status", text: "No session to resume, starting over" });
  }
  return stream(cwd, prompt);
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, env: buildEnv() });
  return stdout.trim();
}

async function ensureWorktree(projectPath: string, projectSlug: string, taskSlug: string): Promise<{ branch: string; worktreePath: string }> {
  const branch = `mdless/${taskSlug}`;
  const worktreePath = join(worktreesDir(), projectSlug, taskSlug);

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

// Asks the build agent to prove the work in the PR body: images and checks.
const EVIDENCE_SECTION = `### Evidence

Every PR must show that the work is done well. Keep all evidence files in \`.mdless-evidence/\` in the worktree; never commit them. Run \`mdless evidence ...\` (or \`npx -y @mdless/cli@latest evidence ...\` if \`mdless\` is not on PATH).
- UI change: start the app, take screenshots before and after the change, and save them as PNG in \`.mdless-evidence/\`.
- No UI change: write a simple, clean HTML page (a flow, an ERD, or a before/after diagram of what changed) and render it with \`mdless evidence render .mdless-evidence/diagram.html .mdless-evidence/diagram.png\` (\`--width\`/\`--height\` set the size).
- Publish the PNGs with \`mdless evidence publish .mdless-evidence/*.png\`. It pushes them to the \`mdless-evidence\` branch, outside the PR diff, and prints one Markdown image line per file.
- In the PR body, add a \`## Evidence\` section with those \`![alt](url)\` lines (Markdown syntax, not \`<img>\`).
- Always add a \`## Checks\` section with a short code block summarizing typecheck, test, and build results (eg the count of passing tests).
- If you cannot make an image (no Chrome, no GitHub remote, the app will not start), say why in the PR body instead of leaving it out silently.`;

function buildExecutionPrompt(params: {
  taskFile: string;
  planContent: string;
  imageAbsPaths: string[];
  worktreePath: string;
  branch: string | null;
  isNoProject: boolean;
}): string {
  const { taskFile, planContent, imageAbsPaths, worktreePath, branch, isNoProject } = params;
  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached reference screenshots (inspect with Read before making UI changes):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
      : "";

  const shipSection = isNoProject
    ? `Complete the task cleanly in ${worktreePath}, verify your results, and mark completed steps as \`- [x]\` in ${taskFile}.`
    : `You are working inside an isolated git worktree at ${worktreePath} on branch \`${branch}\`.
- Implement every phase and step in the plan cleanly.
- If dependencies are missing in this fresh worktree, install them first (e.g. \`bun install\` / \`npm install\`).
- As you finish each step, update ${taskFile} to check off \`- [x]\` so the builder sees live progress in mdless.
- Run the repository's typecheck, tests, and build checks and fix any failures before finishing.
- Commit your work cleanly on \`${branch}\` and push it (\`git push -u origin ${branch}\`).
- Open a Pull Request with \`gh pr create --title "..." --body-file .mdless-evidence/pr.md\`: a clear title, a short summary, and the evidence below.
- Do NOT merge the PR. End your final message with the PR URL.

${EVIDENCE_SECTION}`;

  return `## You are running autonomously in mdless

No human is watching this session. Maximize autonomy:
- Never stop to ask questions or wait for approval. Pick reasonable defaults and complete the task end-to-end.
- Plan file on disk: ${taskFile}

${shipSection}
${imagesSection}
## Implementation plan

${planContent}`;
}

function buildResumePrompt(params: { taskFile: string; branch: string | null; isNoProject: boolean }): string {
  const { taskFile, branch, isNoProject } = params;
  const finish = isNoProject
    ? `Finish the remaining steps, verify your results, and check them off in ${taskFile}.`
    : `Finish the remaining steps, check them off in ${taskFile}, run the checks, commit and push \`${branch}\`, and open the Pull Request with its evidence, as asked before (or update it if it is already open). Do NOT merge it. End your final message with the PR URL.`;
  return `mdless stopped you in the middle of this task (the app was closed or restarted). Continue from where you stopped.
- Never stop to ask questions or wait for approval.
- Look at the plan in ${taskFile}${isNoProject ? "" : " and at the worktree (`git status`, `git log`)"} to see what is already done.
- ${finish}`;
}

export type PrDetails = {
  title: string;
  body: string;
  state: string;
  url: string;
};

// Evidence images live on the mdless-evidence branch. Raw GitHub URLs need a
// login for private repositories, so fetch them with gh and show data URLs.
async function loadEvidenceImage(slug: string, path: string): Promise<string | null> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const { stdout } = await execFileAsync(
    "gh",
    ["api", `repos/${slug}/contents/${encoded}?ref=mdless-evidence`, "-H", "Accept: application/vnd.github.raw"],
    { env: buildEnv(), timeout: 15_000, encoding: "buffer", maxBuffer: 32 * 1024 * 1024 },
  );
  const ext = path.split(".").pop()?.toLowerCase() ?? "png";
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/png";
  return `data:${mime};base64,${Buffer.from(stdout).toString("base64")}`;
}

export async function readPrDetails(url: string): Promise<PrDetails> {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+/.test(url)) {
    throw new Error("Invalid GitHub PR URL");
  }
  const { stdout } = await execFileAsync(
    "gh",
    ["pr", "view", url, "--json", "title,body,state,url"],
    { env: buildEnv(), timeout: 15_000 },
  );
  const parsed = JSON.parse(stdout) as Partial<PrDetails>;
  return {
    title: parsed.title ?? "Pull Request",
    body: await inlineEvidenceImages(parsed.body ?? "", loadEvidenceImage),
    state: parsed.state ?? "OPEN",
    url: parsed.url ?? url,
  };
}

export async function runBuilder(params: {
  taskFile: string;
  projectSlug: string;
  projectPath: string;
  taskSlug: string;
  isNoProject?: boolean;
  // Continue the last build session, eg after the app restarted mid-build.
  resume?: boolean;
}): Promise<void> {
  const { taskFile, projectSlug, projectPath, taskSlug, isNoProject = false, resume = false } = params;
  if (runs.get(taskFile)?.status === "running") return;
  const control = startControl(taskFile);
  const startedAt = Date.now();
  await appendLog(taskFile, {
    at: startedAt,
    kind: "status",
    text: resume ? "Resuming the build…" : "Getting things ready…",
  });
  runs.set(taskFile, {
    kind: "build",
    status: "running",
    detail: "Getting things ready…",
    startedAt,
  });
  emit();

  try {
    let cwd = projectPath;
    let branch: string | null = null;
    let worktreePath: string | null = null;

    if (!isNoProject) {
      const wt = await ensureWorktree(projectPath, projectSlug, taskSlug);
      branch = wt.branch;
      worktreePath = wt.worktreePath;
      cwd = wt.worktreePath;
      checkStopped(control);
      await appendLog(taskFile, { at: Date.now(), kind: "status", text: "Workspace ready, starting build…" });
    }

    const initialRaw = await readFile(taskFile, "utf8");
    const updatedRaw = updateTaskFrontMatter(initialRaw, {
      status: "build",
      branch,
      worktree: worktreePath,
    });
    await writeFile(taskFile, updatedRaw, "utf8");

    const imageAbsPaths = extractPlanImages(updatedRaw)
      .map((img) => img.path)
      .filter((p) => !/^https?:\/\//i.test(p))
      .map((p) => resolvePlanImagePath(taskFile, p))
      .filter((p): p is string => p !== null);

    runs.set(taskFile, { kind: "build", status: "running", detail: "Getting started…", startedAt });
    emit();

    const prompt = buildExecutionPrompt({
      taskFile,
      planContent: updatedRaw,
      imageAbsPaths,
      worktreePath: cwd,
      branch,
      isNoProject,
    });

    const { allText } = await runAgentSession({
      taskFile,
      kind: "build",
      cwd,
      prompt,
      resumePrompt: resume ? buildResumePrompt({ taskFile, branch, isNoProject }) : undefined,
      startedAt,
      writingDetail: "Bringing it to life…",
      control,
    });

    const prUrl = isNoProject ? null : (extractPrUrl(allText) ?? (await detectBranchPrUrl(cwd)));
    checkStopped(control);
    const latestRaw = await readFile(taskFile, "utf8");
    const finalRaw = updateTaskFrontMatter(latestRaw, {
      status: isNoProject ? "done" : "review",
      pr: prUrl,
    });
    await writeFile(taskFile, finalRaw, "utf8");
    await appendLog(taskFile, {
      at: Date.now(),
      kind: "status",
      text: prUrl ? `Build finished · PR opened: ${prUrl}` : "Build finished",
    });

    runs.delete(taskFile);
    emit();
  } catch (err) {
    if (control.stopped) return;
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(taskFile, { at: Date.now(), kind: "error", text: message });
    runs.set(taskFile, { kind: "build", status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  } finally {
    endControl(taskFile, control);
  }
}

async function readPrMergeState(url: string): Promise<{ merged: boolean; headRefOid: string | null }> {
  try {
    const { stdout } = await execFileAsync("gh", ["pr", "view", url, "--json", "state,headRefOid"], {
      env: buildEnv(),
      timeout: 15_000,
    });
    const parsed = JSON.parse(stdout) as { state?: string; headRefOid?: string };
    return {
      merged: (parsed.state ?? "").toUpperCase() === "MERGED",
      headRefOid: typeof parsed.headRefOid === "string" && parsed.headRefOid.trim() ? parsed.headRefOid.trim() : null,
    };
  } catch {
    return { merged: false, headRefOid: null };
  }
}

async function detectAuthoritativeDefaultBranch(projectPath: string, prUrl: string): Promise<string | null> {
  // Query the PR's repository first so fork checkouts don't pick the fork's default branch.
  const repoMatch = prUrl.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/\d+/);
  if (repoMatch) {
    try {
      const { stdout } = await execFileAsync(
        "gh",
        ["repo", "view", repoMatch[1], "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"],
        { env: buildEnv(), timeout: 15_000 },
      );
      const name = stdout.trim();
      if (name) return name;
    } catch {}
  }
  try {
    const { stdout } = await execFileAsync("gh", ["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"], {
      cwd: projectPath,
      env: buildEnv(),
      timeout: 15_000,
    });
    const name = stdout.trim();
    if (name) return name;
  } catch {
    // Fall back to git remote HEAD resolution.
  }
  return resolveDefaultBranch(projectPath, buildEnv());
}

export async function runMerger(params: {
  taskFile: string;
  projectPath: string;
  prUrl: string;
  worktreePath: string | null;
  mergedBranch?: string | null;
  // Continue the last merge session, eg after the app restarted mid-merge.
  resume?: boolean;
}): Promise<void> {
  const { taskFile, projectPath, prUrl, worktreePath, mergedBranch = null, resume = false } = params;
  if (runs.get(taskFile)?.status === "running") return;
  const control = startControl(taskFile);
  const startedAt = Date.now();
  await appendLog(taskFile, { at: startedAt, kind: "status", text: "Getting ready to merge…" });
  runs.set(taskFile, { kind: "merge", status: "running", detail: "Getting ready to merge…", startedAt });
  emit();

  try {
    let cwd = projectPath;
    if (worktreePath) {
      try {
        await access(worktreePath);
        cwd = worktreePath;
      } catch {
        cwd = projectPath;
      }
    }

    const defaultBranch = await detectAuthoritativeDefaultBranch(projectPath, prUrl);
    checkStopped(control);

    const initialRaw = await readFile(taskFile, "utf8");
    await writeFile(taskFile, updateTaskFrontMatter(initialRaw, { status: "shipping" }), "utf8");

    // If the PR is already merged (e.g. resuming post-merge cleanup after a restart),
    // skip launching the merge agent and go straight to syncing and marking Done.
    let prState = await readPrMergeState(prUrl);
    checkStopped(control);

    if (!prState.merged) {
      const targetGuidance = defaultBranch
        ? `If the PR targets a stale/deleted base branch instead of the repository's default branch (\`${defaultBranch}\`), retarget it with \`gh pr edit ${prUrl} --base ${defaultBranch}\` and rebase/resolve any merge conflicts cleanly in ${cwd}.`
        : `If the PR targets a stale/deleted base branch instead of the repository's default branch, retarget it to the default branch and rebase/resolve any merge conflicts cleanly in ${cwd}.`;

      const prompt = `## You are running autonomously in mdless

The builder approved this task and clicked Merge. Your job is to get Pull Request ${prUrl} cleanly merged into the repository's default branch${defaultBranch ? ` (\`${defaultBranch}\`)` : ""}.

- Never stop to ask questions or wait for confirmation.
- Inspect the PR state, base branch, conflicts, and CI checks using \`gh pr view ${prUrl}\` and \`gh pr checks ${prUrl}\`.
- ${targetGuidance}
- If any CI checks fail or conflicts exist, fix them, verify checks locally, commit, and push.
- Wait for required checks if they are still running, then merge with \`gh pr merge ${prUrl} --squash --delete-branch\` (fall back to \`--merge\` if squash merge is disabled).
- Verify the PR state is \`MERGED\` before finishing.`;

      const resumePrompt = `mdless stopped you in the middle of merging Pull Request ${prUrl} (the app was closed or restarted). Continue from where you stopped: check its state and CI checks, fix what is left, merge it, and verify it is \`MERGED\`. Never stop to ask questions.`;
      await runAgentSession({
        taskFile,
        kind: "merge",
        cwd,
        prompt,
        resumePrompt: resume ? resumePrompt : undefined,
        startedAt,
        writingDetail: "Shipping it…",
        control,
      });
      checkStopped(control);

      prState = await readPrMergeState(prUrl);
      if (!prState.merged) {
        throw new Error("The agent finished, but the pull request is not merged yet.");
      }
    }

    runs.set(taskFile, { kind: "merge", status: "running", detail: "Updating your project…", startedAt });
    emit();
    const sync = await syncLocalDefaultBranch(projectPath, {
      worktreePath,
      mergedBranch,
      mergedHeadSha: prState.headRefOid,
      defaultBranch,
      env: buildEnv(),
    });
    checkStopped(control);
    const branchLabel = sync.branch ?? defaultBranch ?? "default branch";
    const syncMsg =
      sync.outcome === "updated" || sync.outcome === "rebased"
        ? `Local ${branchLabel} is up to date`
        : sync.outcome === "dirty"
          ? `Merged (skipped local ${branchLabel} sync because of uncommitted edits)`
          : sync.outcome === "conflict"
            ? `Merged (local ${branchLabel} has diverging commits; sync manually)`
            : sync.outcome === "unknown-branch"
              ? "Merged (could not determine default branch; skipped local sync)"
              : null;
    if (syncMsg) {
      await appendLog(taskFile, { at: Date.now(), kind: "status", text: syncMsg });
    }
    if (sync.worktreeSkipReason) {
      const reasonText =
        sync.worktreeSkipReason === "dirty"
          ? "uncommitted edits"
          : sync.worktreeSkipReason === "unpushed"
            ? "unpushed local commits"
            : "branch mismatch";
      await appendLog(taskFile, {
        at: Date.now(),
        kind: "status",
        text: `Kept task worktree (${reasonText})`,
      });
    }

    const latestRaw = await readFile(taskFile, "utf8");
    await writeFile(
      taskFile,
      updateTaskFrontMatter(latestRaw, {
        status: "done",
        ...(sync.worktreeRemoved ? { worktree: null } : {}),
      }),
      "utf8",
    );
    await appendLog(taskFile, { at: Date.now(), kind: "status", text: "Merged and done!" });
    runs.delete(taskFile);
    emit();
  } catch (err) {
    if (control.stopped) return;
    // If the PR is still open, restore Review so the task is never stuck in Shipping.
    const stillOpen = !(await readPrMergeState(prUrl).then((s) => s.merged).catch(() => false));
    if (stillOpen) {
      try {
        const latestRaw = await readFile(taskFile, "utf8");
        await writeFile(taskFile, updateTaskFrontMatter(latestRaw, { status: "review" }), "utf8");
      } catch {}
    }
    const message = err instanceof Error ? err.message : String(err);
    await appendLog(taskFile, { at: Date.now(), kind: "error", text: message });
    runs.set(taskFile, { kind: "merge", status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  } finally {
    endControl(taskFile, control);
  }
}
