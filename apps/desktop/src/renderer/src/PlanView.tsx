import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Plan, PlanningStatus, Project } from "../../shared/api";
import { NO_PROJECT_SLUG, STATUSES, STATUS_LABELS, age, projectColor, type Status } from "./format";
import { ProgressRing, SpinnerIcon, StatusIcon } from "./icons";

type Props = {
  plan: Plan;
  project: Project | null;
  slugs: string[];
  planningState: PlanningStatus | null;
  onBack: () => void;
};

function stripFrontMatter(raw: string): string {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? raw.slice(match[0].length) : raw;
}

function updateStatusInMarkdown(raw: string, status: Status): string {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return `---\nstatus: ${status}\n---\n\n${raw}`;
  const fm = match[1];
  const updated = /^status\s*:.*$/m.test(fm) ? fm.replace(/^status\s*:.*$/m, `status: ${status}`) : `status: ${status}\n${fm}`;
  return `---\n${updated}\n---${raw.slice(match[0].length)}`;
}

function toggleTaskInMarkdown(raw: string, taskIndex: number): string {
  const body = stripFrontMatter(raw);
  const offset = raw.length - body.length;
  const lines = body.split(/\r?\n/);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
    if (!m) continue;
    if (seen === taskIndex) {
      lines[i] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}`;
      break;
    }
    seen++;
  }
  return raw.slice(0, offset) + lines.join("\n");
}

function appendImageToMarkdown(raw: string, alt: string, relPath: string): string {
  const line = `![${alt}](${relPath})`;
  const h2 = raw.search(/\r?\n##\s+/);
  if (h2 !== -1) {
    return `${raw.slice(0, h2).trimEnd()}\n\n${line}\n${raw.slice(h2)}`;
  }
  return `${raw.trimEnd()}\n\n${line}\n`;
}

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    else parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

type Block =
  | { kind: "h1"; text: string }
  | { kind: "h2"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "task"; text: string; done: boolean; taskIndex: number }
  | { kind: "bullet"; text: string }
  | { kind: "image"; alt: string; src: string }
  | { kind: "code"; text: string }
  | { kind: "p"; text: string };

function parseBlocks(body: string): Block[] {
  const lines = body.split(/\r?\n/);
  const blocks: Block[] = [];
  let taskIndex = 0;
  let inCode = false;
  let codeLines: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        blocks.push({ kind: "code", text: codeLines.join("\n") });
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) continue;

    const img = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (img) {
      blocks.push({ kind: "image", alt: img[1], src: img[2] });
      continue;
    }
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    if (h1) {
      blocks.push({ kind: "h1", text: h1[1] });
      continue;
    }
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      blocks.push({ kind: "h2", text: h2[1] });
      continue;
    }
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) {
      blocks.push({ kind: "h3", text: h3[1] });
      continue;
    }
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (task) {
      blocks.push({ kind: "task", done: task[1] !== " ", text: task[2], taskIndex: taskIndex++ });
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      blocks.push({ kind: "bullet", text: bullet[1] });
      continue;
    }
    blocks.push({ kind: "p", text: trimmed });
  }
  if (inCode && codeLines.length > 0) blocks.push({ kind: "code", text: codeLines.join("\n") });
  return blocks;
}

function PlanAssetImage({ planFile, src, alt }: { planFile: string; src: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (/^https?:\/\//i.test(src)) {
      setUrl(src);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    window.mdless.readPlanAsset(planFile, src).then((asset) => {
      if (!active) return;
      if (!asset) {
        setMissing(true);
        return;
      }
      const bytes = new Uint8Array(asset.data.byteLength);
      bytes.set(asset.data);
      const blob = new Blob([bytes], { type: asset.mimeType });
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [planFile, src]);

  if (missing) return <div className="plan-img-missing">Missing image: {src}</div>;
  if (!url) return null;
  return (
    <figure className="plan-figure">
      <img src={url} alt={alt} />
    </figure>
  );
}

export function PlanView({ plan, project, slugs, planningState, onBack }: Props) {
  const [raw, setRaw] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [dirty, setDirty] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawRef = useRef<string | null>(null);
  rawRef.current = raw;

  const load = useCallback(async () => {
    const content = await window.mdless.readPlan(plan.file);
    setRaw(content);
    setDirty(false);
  }, [plan.file]);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh when updated externally on disk, unless the user has unsaved edits.
  useEffect(() => {
    if (!dirty) void load();
  }, [plan.updatedAt, dirty, load]);

  const flushSave = useCallback(
    async (next: string) => {
      window.clearTimeout(saveTimer.current);
      await window.mdless.writePlan(plan.file, next);
      setDirty(false);
    },
    [plan.file],
  );

  const scheduleSave = useCallback(
    (next: string) => {
      setRaw(next);
      setDirty(true);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void flushSave(next);
      }, 350);
    },
    [flushSave],
  );

  useEffect(() => {
    return () => {
      window.clearTimeout(saveTimer.current);
    };
  }, []);

  const handleStatusChange = async (status: Status) => {
    if (raw === null) return;
    const next = updateStatusInMarkdown(raw, status);
    setRaw(next);
    await flushSave(next);
  };

  const handleToggleTask = async (taskIndex: number) => {
    if (raw === null) return;
    const next = toggleTaskInMarkdown(raw, taskIndex);
    setRaw(next);
    await flushSave(next);
  };

  const handlePasteImages = useCallback(
    async (files: File[]) => {
      const current = rawRef.current;
      if (current === null) return;
      const imageFiles = files.filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length === 0) return;

      let next = current;
      const inserted: string[] = [];
      for (const file of imageFiles) {
        const rel = await window.mdless.addPlanImage(plan.file, {
          name: file.name || undefined,
          mimeType: file.type || "image/png",
          data: new Uint8Array(await file.arrayBuffer()),
        });
        const alt = file.name?.replace(/\.[^.]+$/, "").replace(/[\[\]]/g, "") || "Image";
        inserted.push(`![${alt}](${rel})`);
      }

      if (mode === "edit" && textareaRef.current) {
        const el = textareaRef.current;
        const start = el.selectionStart ?? next.length;
        const end = el.selectionEnd ?? next.length;
        const snippet = inserted.join("\n");
        next = `${next.slice(0, start)}${snippet}${next.slice(end)}`;
      } else {
        for (const md of inserted) {
          const m = md.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
          if (m) next = appendImageToMarkdown(next, m[1], m[2]);
        }
      }
      setRaw(next);
      await flushSave(next);
    },
    [flushSave, mode, plan.file],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = Array.from(event.clipboardData?.items ?? []);
      const files = items
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      const fallback =
        files.length > 0 ? files : Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (fallback.length === 0) return;
      event.preventDefault();
      void handlePasteImages(fallback);
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && rawRef.current !== null) {
        event.preventDefault();
        void flushSave(rawRef.current);
      }
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
    };
  }, [flushSave, handlePasteImages]);

  const blocks = useMemo(() => (raw === null ? [] : parseBlocks(stripFrontMatter(raw))), [raw]);
  const isPlanning = planningState?.status === "running";
  const isError = planningState?.status === "error";

  return (
    <main className="main">
      <div className="top">
        <div className="crumb">
          <button
            className="back-btn"
            onClick={async () => {
              if (dirty && rawRef.current !== null) await flushSave(rawRef.current);
              onBack();
            }}
          >
            ← Tasks
          </button>
          <span>/</span>
          {project && (
            <>
              <span className="proj-tag">
                <span
                  className="proj-dot"
                  style={{
                    background: project.slug === NO_PROJECT_SLUG ? "#71717a" : projectColor(project.slug, slugs),
                  }}
                />
                {project.name}
              </span>
              <span>/</span>
            </>
          )}
          <b className="ellipsis">{plan.title}</b>
        </div>

        <div className="plan-actions">
          <button
            className="btn"
            disabled={isPlanning}
            onClick={() => void window.mdless.replan(plan.file)}
            title="Run the planner agent to regenerate this plan"
          >
            {isPlanning ? "Planning…" : "Regenerate plan"}
          </button>
          <label className="stage-select">
            {isPlanning ? <SpinnerIcon /> : <StatusIcon status={plan.status} />}
            <select value={plan.status} onChange={(e) => void handleStatusChange(e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <div className="seg">
            <button
              className={mode === "view" ? "on" : ""}
              onClick={async () => {
                if (dirty && rawRef.current !== null) await flushSave(rawRef.current);
                setMode("view");
              }}
            >
              View
            </button>
            <button className={mode === "edit" ? "on" : ""} onClick={() => setMode("edit")}>
              Edit
            </button>
          </div>
        </div>
      </div>

      {isPlanning && (
        <div className="plan-banner">
          <SpinnerIcon />
          <span>
            <b>Writing implementation plan</b> · {planningState.detail}
          </span>
        </div>
      )}

      {isError && (
        <div className="plan-banner plan-banner-err">
          <span>
            <b>Planning failed:</b> {planningState.detail}
          </span>
          <button className="btn" onClick={() => void window.mdless.replan(plan.file)}>
            Retry
          </button>
        </div>
      )}

      {mode === "edit" ? (
        <div className="plan-editor-wrap">
          <textarea
            ref={textareaRef}
            autoFocus
            className="plan-editor"
            spellCheck={false}
            value={raw ?? ""}
            onChange={(e) => scheduleSave(e.target.value)}
            onBlur={() => {
              if (dirty && rawRef.current !== null) void flushSave(rawRef.current);
            }}
          />
          <div className="plan-editor-bar">
            <span>{dirty ? "Saving..." : "Saved"}</span>
            <span>{window.mdless.platform === "darwin" ? "⌘V" : "Ctrl+V"} to paste images</span>
          </div>
        </div>
      ) : (
        <div className="scroll">
          <article className="plan-doc">
            <div className="plan-meta">
              {plan.tasksTotal > 0 && (
                <span className="pill">
                  <ProgressRing done={plan.tasksDone} total={plan.tasksTotal} />
                  {plan.tasksDone}/{plan.tasksTotal} steps
                </span>
              )}
              {plan.source && <span className="pill">{plan.source}</span>}
              <span className="plan-updated">Updated {age(plan.updatedAt)}</span>
            </div>

            {blocks.map((block, i) => {
              switch (block.kind) {
                case "h1":
                  return <h1 key={i}>{renderInline(block.text)}</h1>;
                case "h2":
                  return <h2 key={i}>{renderInline(block.text)}</h2>;
                case "h3":
                  return <h3 key={i}>{renderInline(block.text)}</h3>;
                case "task":
                  return (
                    <label key={i} className={`plan-task ${block.done ? "is-done" : ""}`}>
                      <input type="checkbox" checked={block.done} onChange={() => void handleToggleTask(block.taskIndex)} />
                      <span>{block.text ? renderInline(block.text) : <em className="plan-empty-task">Empty task</em>}</span>
                    </label>
                  );
                case "bullet":
                  return (
                    <div key={i} className="plan-bullet">
                      <span>•</span>
                      <span>{renderInline(block.text)}</span>
                    </div>
                  );
                case "image":
                  return <PlanAssetImage key={i} planFile={plan.file} src={block.src} alt={block.alt} />;
                case "code":
                  return (
                    <pre key={i} className="plan-code">
                      <code>{block.text}</code>
                    </pre>
                  );
                case "p":
                  return <p key={i}>{renderInline(block.text)}</p>;
              }
            })}
          </article>
        </div>
      )}
    </main>
  );
}
