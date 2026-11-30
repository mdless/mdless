import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AgentLogEntry, Plan, PlanningStatus, Project } from "../../shared/api";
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
  | { kind: "task"; text: string; done: boolean }
  | { kind: "bullet"; text: string; indent: boolean }
  | { kind: "image"; alt: string; src: string }
  | { kind: "code"; text: string }
  | { kind: "p"; text: string };

function parseBlocks(body: string): Block[] {
  const lines = body.split(/\r?\n/);
  const blocks: Block[] = [];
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
      blocks.push({ kind: "task", done: task[1] !== " ", text: task[2] });
      continue;
    }
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    if (bullet) {
      blocks.push({ kind: "bullet", text: bullet[2], indent: bullet[1].length >= 2 });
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
    window.mdless.readAsset(src, planFile).then((asset) => {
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
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<AgentLogEntry[]>([]);

  const load = useCallback(async () => {
    const content = await window.mdless.readPlan(plan.file);
    setRaw(content);
  }, [plan.file]);

  const loadLog = useCallback(async () => {
    const entries = await window.mdless.readAgentLog(plan.file);
    setLog(entries);
  }, [plan.file]);

  useEffect(() => {
    void load();
  }, [load, plan.updatedAt]);

  useEffect(() => {
    void loadLog();
  }, [loadLog, plan.updatedAt, planningState?.detail, planningState?.status]);

  const handleStatusChange = async (status: Status) => {
    if (raw === null) return;
    const next = updateStatusInMarkdown(raw, status);
    setRaw(next);
    await window.mdless.writePlan(plan.file, next);
  };

  const blocks = useMemo(() => (raw === null ? [] : parseBlocks(stripFrontMatter(raw))), [raw]);
  const isRunning = planningState?.status === "running";
  const isBuilding = isRunning && planningState.kind === "build";
  const isError = planningState?.status === "error";
  const canLaunch = plan.status === "plan" && plan.tasksTotal > 0 && !isRunning;
  const prMatch = plan.pr?.match(/\/pull\/(\d+)/);

  return (
    <main className="main">
      <div className="top">
        <div className="crumb">
          <button className="back-btn" onClick={onBack}>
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
          {canLaunch && (
            <button
              className="btn btn-dark"
              onClick={() => void window.mdless.launchBuild(plan.file)}
              title="Launch autonomous build agent in a worktree and open a PR"
            >
              Launch
            </button>
          )}
          <button
            className="btn"
            disabled={isRunning}
            onClick={() => void window.mdless.replan(plan.file)}
            title="Run the planner agent to regenerate this plan"
          >
            {isRunning && !isBuilding ? "Planning…" : "Regenerate plan"}
          </button>
          <label className="stage-select">
            {isRunning ? <SpinnerIcon color={isBuilding ? "#d97706" : "#7c3aed"} /> : <StatusIcon status={plan.status} />}
            <select value={plan.status} onChange={(e) => void handleStatusChange(e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {isRunning && (
        <div className={`plan-banner ${isBuilding ? "plan-banner-build" : ""}`}>
          <SpinnerIcon color={isBuilding ? "#d97706" : "#7c3aed"} />
          <span>
            <b>{isBuilding ? "Building in worktree" : "Writing implementation plan"}</b> · {planningState.detail}
          </span>
        </div>
      )}

      {isError && (
        <div className="plan-banner plan-banner-err">
          <span>
            <b>{planningState.kind === "build" ? "Build failed:" : "Planning failed:"}</b> {planningState.detail}
          </span>
          <button
            className="btn"
            onClick={() =>
              void (planningState.kind === "build"
                ? window.mdless.launchBuild(plan.file)
                : window.mdless.replan(plan.file))
            }
          >
            Retry
          </button>
        </div>
      )}

      <div className="scroll">
        <article className="plan-doc">
          <div className="plan-meta">
            {plan.tasksTotal > 0 && (
              <span className="pill">
                <ProgressRing done={plan.tasksDone} total={plan.tasksTotal} />
                {plan.tasksDone}/{plan.tasksTotal} steps
              </span>
            )}
            {plan.branch && <span className="pill mono">{plan.branch}</span>}
            {plan.pr && (
              <button className="pill pill-link" onClick={() => void window.mdless.openExternal(plan.pr!)}>
                {prMatch ? `PR #${prMatch[1]}` : "Pull Request"} ↗
              </button>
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
                  <div key={i} className={`plan-task ${block.done ? "is-done" : ""}`}>
                    <span className={`plan-check ${block.done ? "is-done" : ""}`} aria-hidden="true">
                      {block.done ? "✓" : ""}
                    </span>
                    <span>{block.text ? renderInline(block.text) : <em className="plan-empty-task">Empty step</em>}</span>
                  </div>
                );
              case "bullet":
                return (
                  <div key={i} className={`plan-bullet ${block.indent ? "is-nested" : ""}`}>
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

          {log.length > 0 && (
            <section className="activity-drawer">
              <button className="activity-toggle" onClick={() => setLogOpen((v) => !v)}>
                <span className="chev">{logOpen ? "▾" : "▸"}</span>
                <span>Agent activity</span>
                <span className="activity-count">{log.length}</span>
                {isRunning && <span className="activity-live">live</span>}
              </button>
              {logOpen && (
                <div className="activity-list">
                  {log.map((entry, idx) => (
                    <div key={`${entry.at}-${idx}`} className={`activity-row kind-${entry.kind}`}>
                      <span className="activity-time">{new Date(entry.at).toTimeString().slice(0, 8)}</span>
                      <span className="activity-text">{entry.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </article>
      </div>
    </main>
  );
}
