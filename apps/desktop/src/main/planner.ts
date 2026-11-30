import { extractPlanImages, mergeGeneratedPlan, resolvePlanImagePath } from "@mdless/core";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export type PlanningStatus = {
  status: "running" | "error";
  detail: string;
  startedAt: number;
};

type Listener = (snapshot: Record<string, PlanningStatus>) => void;

const runs = new Map<string, PlanningStatus>();
const listeners = new Set<Listener>();

function emit() {
  const snapshot = getPlanningSnapshot();
  for (const listener of listeners) listener(snapshot);
}

export function getPlanningSnapshot(): Record<string, PlanningStatus> {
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
  if (name === "Glob") return "Scanning files…";
  if (name === "Grep") return "Searching codebase…";
  return `Using ${name}…`;
}

function buildPlannerPrompt(userPrompt: string, projectPath: string, imageAbsPaths: string[], isNoProject: boolean): string {
  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached screenshots (inspect every one with the Read tool before writing the plan):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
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
- Line 1 MUST be a short, clear, action-oriented \`# Title\` (at most ~60 characters) written in the same language as the user's request.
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
  const startedAt = Date.now();
  runs.set(planFile, { status: "running", detail: "Starting agent…", startedAt });
  emit();

  try {
    const existingRaw = await readFile(planFile, "utf8");
    const imageAbsPaths = extractPlanImages(existingRaw)
      .map((img) => img.path)
      .filter((p) => !/^https?:\/\//i.test(p))
      .map((p) => resolvePlanImagePath(planFile, p))
      .filter((p): p is string => p !== null);

    const fullPrompt = buildPlannerPrompt(prompt, projectPath, imageAbsPaths, isNoProject);

    const generated = await new Promise<string>((resolvePromise, rejectPromise) => {
      const child = spawn(
        "claude",
        [
          "-p",
          fullPrompt,
          "--tools",
          "Read,Glob,Grep",
          "--dangerously-skip-permissions",
          "--verbose",
          "--output-format",
          "stream-json",
        ],
        { cwd: projectPath, env: buildEnv(), stdio: ["ignore", "pipe", "pipe"] },
      );

      let buf = "";
      let stderr = "";
      let resultText = "";
      let lastAssistantText = "";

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
              runs.set(planFile, {
                status: "running",
                detail: summarizeTool(String(block.name ?? "tool"), block.input),
                startedAt,
              });
              emit();
            } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
              texts.push(block.text.trim());
              runs.set(planFile, { status: "running", detail: "Writing plan…", startedAt });
              emit();
            }
          }
          if (texts.length > 0) lastAssistantText = texts.join("\n\n");
        } else if (evt.type === "result") {
          if (typeof evt.result === "string" && evt.result.trim()) {
            resultText = evt.result.trim();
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
        if (!text.trim()) {
          rejectPromise(new Error("Agent returned an empty plan."));
          return;
        }
        resolvePromise(text);
      });
    });

    const latestRaw = await readFile(planFile, "utf8");
    const merged = mergeGeneratedPlan(latestRaw, generated);
    await writeFile(planFile, merged, "utf8");
    runs.delete(planFile);
    emit();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    runs.set(planFile, { status: "error", detail: message.slice(0, 160), startedAt });
    emit();
  }
}
