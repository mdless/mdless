import { useCallback, useEffect, useState } from "react";
import type { AgentLogEntry, Plan, PlanningStatus, Project } from "../../shared/api";
import { NO_PROJECT_SLUG, STATUSES, STATUS_LABELS, age, projectColor, type Status } from "./format";
import { ProgressRing, SpinnerIcon, StatusIcon } from "./icons";
import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { MarkdownDoc } from "./MarkdownDoc";

type Props = {
  plan: Plan;
  project: Project | null;
  slugs: string[];
  planningState: PlanningStatus | null;
  onOpenPr: (url: string) => void;
  onBack: () => void;
  onDeleted: () => void;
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

export function PlanView({ plan, project, slugs, planningState, onOpenPr, onBack, onDeleted }: Props) {
  const [raw, setRaw] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<AgentLogEntry[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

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
                    background: project.slug === NO_PROJECT_SLUG ? "var(--muted)" : projectColor(project.slug, slugs),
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
              title="Let the agent build this task and open it for review"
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
          <button className="btn" onClick={() => setConfirmingDelete(true)} title="Delete this task from mdless">
            Delete
          </button>
        </div>
      </div>

      {isRunning && (
        <div className={`plan-banner ${isBuilding ? "plan-banner-build" : ""}`}>
          <SpinnerIcon color={isBuilding ? "#d97706" : "#7c3aed"} />
          <span>
            <b>{isBuilding ? "Building your task" : "Sketching your plan"}</b> · {planningState.detail}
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
            {plan.pr && (
              <button
                className="pill pill-link"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey) void window.mdless.openExternal(plan.pr!);
                  else onOpenPr(plan.pr!);
                }}
                title={`View PR description (${window.mdless.platform === "darwin" ? "⌘" : "Ctrl+"}+click to open on GitHub)`}
              >
                {prMatch ? `PR #${prMatch[1]}` : "Pull Request"}
              </button>
            )}
            {plan.source && <span className="pill">{plan.source}</span>}
            <span className="plan-updated">Updated {age(plan.updatedAt)}</span>
          </div>

          {raw !== null && <MarkdownDoc markdown={stripFrontMatter(raw)} contextFile={plan.file} />}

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

      {confirmingDelete && (
        <DeleteTaskDialog
          plan={plan}
          isRunning={isRunning}
          onClose={() => setConfirmingDelete(false)}
          onDeleted={onDeleted}
        />
      )}
    </main>
  );
}
