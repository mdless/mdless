// Turns the events of a Claude Code stream into readable log entries: what
// the agent wrote, which tools it called with what, and what they returned.

import { isAbsolute, relative } from "node:path";

// Tool output kept in the log, per result. Enough to see what went wrong.
export const MAX_RESULT_CHARS = 4000;
// Tool input kept in the log, eg a long Bash command.
export const MAX_INPUT_CHARS = 600;

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  const rest = text.length - max;
  return `${text.slice(0, max).trimEnd()}\n… ${rest} more characters`;
}

function shortPath(path: string, cwd: string): string {
  if (!isAbsolute(path)) return path;
  const rel = relative(cwd, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// One line that says what the tool works on: the command, the file, the
// pattern or the URL. Paths inside the project are shown relative to it.
export function describeToolInput(name: string, input: unknown, cwd: string): string {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const path = str(args.file_path) ?? str(args.notebook_path) ?? str(args.path);
  let summary: string | null = null;
  switch (name) {
    case "Bash":
      summary = str(args.command);
      break;
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      summary = path ? shortPath(path, cwd) : null;
      break;
    case "Glob":
    case "Grep": {
      const pattern = str(args.pattern);
      const where = path ? shortPath(path, cwd) : str(args.glob);
      summary = pattern ? (where ? `${pattern} in ${where}` : pattern) : where;
      break;
    }
    case "WebFetch":
      summary = str(args.url);
      break;
    case "WebSearch":
      summary = str(args.query);
      break;
    case "Task":
    case "Agent":
      summary = str(args.description) ?? str(args.prompt);
      break;
    case "Skill":
      summary = str(args.skill) ?? str(args.command);
      break;
    case "TodoWrite":
      summary = Array.isArray(args.todos) ? `${args.todos.length} todos` : null;
      break;
  }
  if (!summary) {
    // Other tools (MCP and the like): the first text argument, or the JSON.
    summary = Object.values(args).map(str).find(Boolean) ?? (Object.keys(args).length ? JSON.stringify(args) : "");
  }
  return truncateText(summary, MAX_INPUT_CHARS);
}

// The text of a tool_result block: a string, or a list of text and image parts.
export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (part?.type === "text" && typeof part.text === "string") return part.text;
      if (part?.type === "image") return "[image]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}
