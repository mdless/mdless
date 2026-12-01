import { useCallback, useEffect, useState } from "react";
import type { AgentLogEntry, Task, PlanningStatus, Project } from "../../shared/api";
import {
  NO_PROJECT_SLUG,
  STATUSES,
  STATUS_LABELS,
  age,
  formatSourceLabel,
  isAgentStopped,
  projectColor,
  type Status,
} from "./format";
import { Chevron, ProgressRing, SpinnerIcon, StatusIcon } from "./icons";
import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { CommentDialog } from "./CommentDialog";
import { MarkdownDoc, type CommentTarget } from "./MarkdownDoc";

type Props = {
  task: Task;
  project: Project | null;
  slugs: string[];
  planningState: PlanningStatus | null;
  isRenaming?: boolean;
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

export function TaskView({ task, project, slugs, planningState, isRenaming = false, onOpenPr, onBack, onDeleted }: Props) {
  const [raw, setRaw] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<AgentLogEntry[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(null);

  const load = useCallback(async () => {
    const content = await window.mdless.readTask(task.file);
    setRaw(content);
  }, [task.file]);

  const loadLog = useCallback(async () => {
    const entries = await window.mdless.readAgentLog(task.file);
    setLog(entries);
  }, [task.file]);

  useEffect(() => {
    void load();
  }, [load, task.updatedAt]);

  useEffect(() => {
    void loadLog();
  }, [loadLog, task.updatedAt, planningState?.detail, planningState?.status]);

  const handleStatusChange = async (status: Status) => {
    if (raw === null) return;
    const next = updateStatusInMarkdown(raw, status);
    setRaw(next);
    await window.mdless.writeTask(task.file, next);
  };

  const isRunning = planningState?.status === "running";
  const isBuilding = isRunning && planningState.kind === "build";
  const isMerging = isRunning && planningState.kind === "merge";
  const isError = planningState?.status === "error";
  const isStopped = isAgentStopped(task, planningState);
  // A stopped merge goes back to Review, where its PR waits. A stopped build goes back to Plan.
  const stoppedBackTo: Status = task.status === "shipping" ? "review" : "plan";
  const canPlan = task.status === "backlog" && !isRunning;
  const canLaunch = task.status === "plan" && task.stepsTotal > 0 && !isRunning;
  const canMerge = (task.status === "review" || task.status === "shipping") && Boolean(task.pr) && !isRunning && !isStopped;
  // Comments go to the agent that wrote the plan, so only while planning and idle.
  const canComment = task.status === "plan" && !isRunning;
  const isRevising = Boolean(planningState?.revising);
  const spinnerColor = isMerging ? "#0070f3" : isBuilding ? "#d97706" : "#7c3aed";
  const prMatch = task.pr?.match(/\/pull\/(\d+)/);
  const sourceLabel = formatSourceLabel(task);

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
          <b className={`ellipsis ${isRenaming ? "is-renaming" : ""}`}>{task.title}</b>
          {isRenaming && (
            <span className="pill pill-planning pill-renaming">
              <SpinnerIcon color="#7c3aed" />
              Picking a title…
            </span>
          )}
        </div>

        <div className="plan-actions">
          {canPlan && (
            <button
              className="btn btn-plan"
              onClick={() => void window.mdless.replan(task.file)}
              title="Let the agent inspect the project and write an implementation plan"
            >
              Plan
            </button>
          )}
          {canLaunch && (
            <button
              className="btn btn-dark"
              onClick={() => void window.mdless.launchBuild(task.file)}
              title="Let the agent build this task and open it for review"
            >
              Launch
            </button>
          )}
          {canMerge && (
            <button
              className="btn btn-merge"
              onClick={() => void window.mdless.mergeTask(task.file)}
              title="Ask the agent to check, resolve conflicts if needed, and merge this PR"
            >
              Merge
            </button>
          )}
          {!canPlan && (
            <button
              className="btn"
              disabled={isRunning}
              onClick={() => void window.mdless.replan(task.file)}
              title="Run the planner agent to regenerate this plan"
            >
              {isRunning && !isBuilding && !isMerging ? "Planning…" : "Regenerate plan"}
            </button>
          )}
          <label className="stage-select">
            {isRunning ? <SpinnerIcon color={spinnerColor} /> : <StatusIcon status={task.status} />}
            <select value={task.status} onChange={(e) => void handleStatusChange(e.target.value as Status)}>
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
        <div className={`plan-banner ${isMerging ? "plan-banner-merge" : isBuilding ? "plan-banner-build" : ""}`}>
          <SpinnerIcon color={spinnerColor} />
          <span>
            <b>
              {isMerging
                ? "Shipping your task"
                : isBuilding
                  ? "Building your task"
                  : isRevising
                    ? "Revising your plan"
                    : "Sketching your plan"}
            </b>{" "}
            ·{" "}
            {planningState.detail}
          </span>
        </div>
      )}

      {isError && (
        <div className="plan-banner plan-banner-err">
          <span>
            <b>
              {planningState.kind === "merge"
                ? "Merge failed:"
                : planningState.kind === "build"
                  ? "Build failed:"
                  : isRevising
                    ? "Revision failed:"
                    : "Planning failed:"}
            </b>{" "}
            {planningState.detail}
          </span>
          {!isRevising && (
            <button
              className="btn"
              onClick={() =>
                void (planningState.kind === "merge"
                  ? window.mdless.mergeTask(task.file)
                  : planningState.kind === "build"
                    ? window.mdless.launchBuild(task.file)
                    : window.mdless.replan(task.file))
              }
            >
              Retry
            </button>
          )}
        </div>
      )}

      {isStopped && (
        <div className="plan-banner plan-banner-err" role="alert">
          <span>
            <b>The agent stopped.</b>{" "}
            {task.status === "shipping" ? "The merge did not finish." : "The build did not finish."} Resume it where it
            stopped, or go back to {STATUS_LABELS[stoppedBackTo]}.
          </span>
          <span className="plan-banner-actions">
            <button
              className="btn"
              onClick={() => void handleStatusChange(stoppedBackTo)}
              title={`Move this task back to ${STATUS_LABELS[stoppedBackTo]}`}
            >
              Back to {STATUS_LABELS[stoppedBackTo]}
            </button>
            <button
              className="btn btn-dark"
              onClick={() => void window.mdless.resumeTask(task.file)}
              title="Continue the same agent session where it stopped"
            >
              Resume
            </button>
          </span>
        </div>
      )}

      <div className="scroll">
        <article className="plan-doc">
          <div className="plan-meta">
            {task.stepsTotal > 0 && (
              <span className="pill">
                <ProgressRing done={task.stepsDone} total={task.stepsTotal} />
                {task.stepsDone}/{task.stepsTotal} steps
              </span>
            )}
            {task.pr && (
              <button
                className="pill pill-link"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey) void window.mdless.openExternal(task.pr!);
                  else onOpenPr(task.pr!);
                }}
                title={`View PR description (${window.mdless.platform === "darwin" ? "⌘" : "Ctrl+"}+click to open on GitHub)`}
              >
                {prMatch ? `PR #${prMatch[1]}` : "Pull Request"}
              </button>
            )}
            {sourceLabel &&
              (task.sourceUrl ? (
                <button
                  className={`pill pill-source ${task.source === "sentry" ? "pill-sentry" : ""}`}
                  onClick={() => void window.mdless.openExternal(task.sourceUrl!)}
                  title={`Open original ${sourceLabel} item in browser`}
                >
                  {sourceLabel} ↗
                </button>
              ) : (
                <span className="pill">{sourceLabel}</span>
              ))}
            <span className="plan-updated">Updated {age(task.updatedAt)}</span>
          </div>

          {raw !== null && (
            <MarkdownDoc
              markdown={stripFrontMatter(raw)}
              contextFile={task.file}
              onCommentLine={canComment ? setCommentTarget : undefined}
            />
          )}

          {(canPlan || canLaunch || canMerge) && (
            <div className="plan-cta">
              {canPlan && (
                <button
                  className="btn btn-plan"
                  onClick={() => void window.mdless.replan(task.file)}
                  title="Let the agent inspect the project and write an implementation plan"
                >
                  Plan
                </button>
              )}
              {canLaunch && (
                <button
                  className="btn btn-dark"
                  onClick={() => void window.mdless.launchBuild(task.file)}
                  title="Let the agent build this task and open it for review"
                >
                  Launch
                </button>
              )}
              {canMerge && (
                <button
                  className="btn btn-merge"
                  onClick={() => void window.mdless.mergeTask(task.file)}
                  title="Ask the agent to check, resolve conflicts if needed, and merge this PR"
                >
                  Merge
                </button>
              )}
            </div>
          )}

          {log.length > 0 && (
            <section className="activity-drawer">
              <button className="activity-toggle" onClick={() => setLogOpen((v) => !v)}>
                <Chevron open={logOpen} />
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

      {commentTarget && canComment && (
        <CommentDialog file={task.file} target={commentTarget} onClose={() => setCommentTarget(null)} />
      )}

      {confirmingDelete && (
        <DeleteTaskDialog
          task={task}
          isRunning={isRunning}
          onClose={() => setConfirmingDelete(false)}
          onDeleted={onDeleted}
        />
      )}
    </main>
  );
}
