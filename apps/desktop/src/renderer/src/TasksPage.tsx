import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Task, TaskImage, PlanningStatus, Project } from "../../shared/api";
import {
  NO_PROJECT,
  NO_PROJECT_SLUG,
  STATUSES,
  STATUS_HINTS,
  STATUS_LABELS,
  age,
  enabledProjectSources,
  formatSourceLabel,
  isAgentStopped,
  projectColor,
  type Status,
} from "./format";
import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { Chevron, ProgressRing, SpinnerIcon, StatusIcon, SyncIcon } from "./icons";

type Props = {
  projects: Project[];
  project: Project | null;
  tasks: Task[];
  planning: Record<string, PlanningStatus>;
  renaming: Set<string>;
  onRegenerateTitle: (file: string) => void;
  onOpenSources?: () => void;
  onOpenTask: (task: Task) => void;
  onOpenPr: (url: string) => void;
};

export function TasksPage({
  projects,
  project,
  tasks,
  planning,
  renaming,
  onRegenerateTitle,
  onOpenSources,
  onOpenTask,
  onOpenPr,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<Status>>(new Set(["done"]));
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<{ text: string; isError?: boolean } | null>(null);
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const names = new Map<string, string>([
    [NO_PROJECT_SLUG, NO_PROJECT.name],
    ...projects.map((p): [string, string] => [p.slug, p.name]),
  ]);
  const slugs = projects.map((p) => p.slug);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  const handleSync = async () => {
    if (syncing || typeof window.mdless.syncSources !== "function") return;
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await window.mdless.syncSources(project?.slug);
      const parts: string[] = [];
      if (res.imported.length > 0) parts.push(`+${res.imported.length} new`);
      if (res.removed.length > 0) parts.push(`${res.removed.length} removed`);
      if (parts.length > 0) {
        setSyncNote({ text: parts.join(" · ") });
      } else if (res.errors.length > 0) {
        setSyncNote({ text: res.errors[0].message, isError: true });
      } else {
        setSyncNote({ text: "Up to date" });
      }
    } catch (err) {
      setSyncNote({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setSyncing(false);
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(() => setSyncNote(null), 4000);
    }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const toggle = (status: Status) => {
    const next = new Set(collapsed);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    setCollapsed(next);
  };

  return (
    <main className="main">
      <div className="top">
        <div className="crumb">
          <span>{project ? project.name : "All projects"}</span>
          <span>/</span>
          <b>Tasks</b>
        </div>
        <div className="plan-actions">
          {syncNote && (
            <span className={`sync-note ${syncNote.isError ? "is-error" : ""}`} title={syncNote.text}>
              {syncNote.text}
            </span>
          )}
          {project?.slug !== NO_PROJECT_SLUG && (
            <button
              className="btn"
              disabled={syncing}
              onClick={() => void handleSync()}
              title="Pull open GitHub issues and Sentry errors into Backlog"
            >
              <SyncIcon spinning={syncing} />
              {syncing ? "Syncing…" : "Sync"}
            </button>
          )}
          {onOpenSources && project && (
            <button className="btn" onClick={onOpenSources} title="Choose which trackers Claude syncs into Backlog">
              Sources
              {enabledProjectSources(project).length > 0 && (
                <span className="source-count">{enabledProjectSources(project).length}</span>
              )}
            </button>
          )}
          <button className="btn btn-dark" onClick={() => setCreating(true)}>
            + New task
          </button>
        </div>
      </div>

      <div className="scroll">
        {tasks.length === 0 ? (
          <EmptyState onCreate={() => setCreating(true)} />
        ) : (
          STATUSES.map((status) => {
            const group = tasks.filter((task) => task.status === status);
            const isCollapsed = collapsed.has(status) || group.length === 0;
            return (
              <section key={status}>
                <button className="group-h" onClick={() => toggle(status)}>
                  <Chevron open={!isCollapsed} />
                  <StatusIcon status={status} />
                  {STATUS_LABELS[status]} <span className="n">{group.length}</span>
                  {STATUS_HINTS[status] && <span className="hint">{STATUS_HINTS[status]}</span>}
                </button>
                {!isCollapsed &&
                  group.map((task) => (
                    <TaskRow
                      key={task.file}
                      task={task}
                      planningState={planning[task.file] ?? null}
                      isRenaming={renaming.has(task.file)}
                      projectName={project ? null : (names.get(task.project) ?? task.project)}
                      color={task.project === NO_PROJECT_SLUG ? "var(--muted)" : projectColor(task.project, slugs)}
                      onOpen={() => onOpenTask(task)}
                      onOpenPr={onOpenPr}
                      onContextMenu={(x, y) =>
                        setMenu({
                          task,
                          x: Math.min(x, window.innerWidth - 188),
                          y: Math.min(y, window.innerHeight - 96),
                        })
                      }
                    />
                  ))}
              </section>
            );
          })
        )}
      </div>

      {menu && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          <button
            disabled={renaming.has(menu.task.file)}
            onClick={() => {
              const file = menu.task.file;
              setMenu(null);
              onRegenerateTitle(file);
            }}
          >
            {renaming.has(menu.task.file) ? "Picking a title…" : "Regenerate title"}
          </button>
          <div className="ctx-sep" />
          <button
            className="danger"
            onClick={() => {
              setDeleting(menu.task);
              setMenu(null);
            }}
          >
            Delete task
          </button>
        </div>
      )}

      {deleting && (
        <DeleteTaskDialog
          task={deleting}
          isRunning={planning[deleting.file]?.status === "running"}
          onClose={() => setDeleting(null)}
        />
      )}

      {creating && (
        <NewTaskDialog
          projects={[...projects, NO_PROJECT]}
          fixedProject={project}
          slugs={slugs}
          onClose={() => setCreating(false)}
        />
      )}
    </main>
  );
}

function prLabel(url: string): string {
  const m = url.match(/\/pull\/(\d+)/);
  return m ? `PR #${m[1]}` : "PR";
}

function TaskRow({
  task,
  planningState,
  isRenaming,
  projectName,
  color,
  onOpen,
  onOpenPr,
  onContextMenu,
}: {
  task: Task;
  planningState: PlanningStatus | null;
  isRenaming: boolean;
  projectName: string | null;
  color: string;
  onOpen: () => void;
  onOpenPr: (url: string) => void;
  onContextMenu: (x: number, y: number) => void;
}) {
  const isRunning = planningState?.status === "running";
  const isBuilding = isRunning && planningState.kind === "build";
  const isMerging = isRunning && planningState.kind === "merge";
  const isError = planningState?.status === "error";
  const isStopped = isAgentStopped(task, planningState);
  const canPlan = task.status === "backlog" && !isRunning;
  const canLaunch = task.status === "plan" && task.stepsTotal > 0 && !isRunning;
  const canMerge = (task.status === "review" || task.status === "shipping") && Boolean(task.pr) && !isRunning && !isStopped;
  const spinnerColor = isMerging ? "#0070f3" : isBuilding ? "#d97706" : "#7c3aed";
  const showRenamingPill = isRenaming && !(isRunning && planningState?.detail === "Picking a title…");
  const sourceLabel = formatSourceLabel(task);

  return (
    <div
      className={`row ${isRunning || isRenaming ? "is-planning" : ""}`}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      title={task.file}
    >
      {isRunning ? (
        <SpinnerIcon color={spinnerColor} />
      ) : isRenaming ? (
        <SpinnerIcon color="#7c3aed" />
      ) : (
        <StatusIcon status={task.status} />
      )}
      <div className="title-wrap">
        {projectName && (
          <span className="proj-tag">
            <span className="proj-dot" style={{ background: color }} />
            {projectName}
          </span>
        )}
        <span className={`title ${isRenaming ? "is-renaming" : ""}`}>{task.title}</span>
        {showRenamingPill && (
          <span className="pill pill-planning pill-renaming">
            <SpinnerIcon color="#7c3aed" />
            Picking a title…
          </span>
        )}
      </div>
      <div className="meta">
        {isRunning && (
          <span className={`pill ${isMerging ? "pill-merging" : isBuilding ? "pill-building" : "pill-planning"}`}>
            {planningState.detail}
          </span>
        )}
        {isError && (
          <span className="pill pill-error" title={planningState.detail}>
            {planningState.kind === "merge" ? "Merge failed" : planningState.kind === "build" ? "Build failed" : "Plan failed"}
          </span>
        )}
        {isStopped && (
          <span className="pill pill-error" title="No agent is running. Open the task to resume it.">
            Agent stopped
          </span>
        )}
        {task.pr && (
          <button
            className="pill pill-link"
            onClick={(e) => {
              e.stopPropagation();
              if (e.metaKey || e.ctrlKey) void window.mdless.openExternal(task.pr!);
              else onOpenPr(task.pr!);
            }}
            title={`View PR description (${window.mdless.platform === "darwin" ? "⌘" : "Ctrl+"}+click to open on GitHub)`}
          >
            {prLabel(task.pr)}
          </button>
        )}
        {sourceLabel && task.source !== "manual" && (
          task.sourceUrl ? (
            <button
              className={`pill pill-source ${task.source === "sentry" ? "pill-sentry" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                void window.mdless.openExternal(task.sourceUrl!);
              }}
              title={`Open original ${sourceLabel} item in browser`}
            >
              {sourceLabel}
            </button>
          ) : (
            <span className="pill">{sourceLabel}</span>
          )
        )}
        {!isRunning && task.phases.length > 1 && <span className="pill">{task.phases.length} phases</span>}
        {!isRunning && task.stepsTotal > 0 && (
          <span className="pill">
            <ProgressRing done={task.stepsDone} total={task.stepsTotal} />
            {task.stepsDone}/{task.stepsTotal}
          </span>
        )}
        {canPlan && (
          <button
            className="btn-launch btn-plan"
            onClick={(e) => {
              e.stopPropagation();
              void window.mdless.replan(task.file);
            }}
            title="Let the agent inspect the project and write an implementation plan"
          >
            Plan
          </button>
        )}
        {canLaunch && (
          <button
            className="btn-launch"
            onClick={(e) => {
              e.stopPropagation();
              void window.mdless.launchBuild(task.file);
            }}
            title="Let the agent build this task and open it for review"
          >
            Launch
          </button>
        )}
        {canMerge && (
          <button
            className="btn-launch btn-merge"
            onClick={(e) => {
              e.stopPropagation();
              void window.mdless.mergeTask(task.file);
            }}
            title="Ask the agent to check, resolve conflicts if needed, and merge this PR"
          >
            Merge
          </button>
        )}
        {isStopped && (
          <button
            className="btn-launch"
            onClick={(e) => {
              e.stopPropagation();
              void window.mdless.resumeTask(task.file);
            }}
            title="Continue the same agent session where it stopped"
          >
            Resume
          </button>
        )}
        {!isRunning && !isStopped && !canPlan && !canLaunch && !canMerge && task.source === "manual" && (
          <span className="pill">{task.source}</span>
        )}
        <span className="age">{age(task.updatedAt)}</span>
      </div>
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <StatusIcon status="backlog" />
      </div>
      <h2>No tasks yet</h2>
      <p>
        Describe what you want to change and mdless launches an agent to inspect the codebase and write the
        implementation plan in <code>~/.mdless</code>.
      </p>
      <button className="btn btn-dark" onClick={onCreate}>
        + New task
      </button>
    </div>
  );
}

type PastedImage = TaskImage & { id: string; previewUrl: string };

function NewTaskDialog({
  projects,
  fixedProject,
  slugs,
  onClose,
}: {
  projects: Project[];
  fixedProject: Project | null;
  slugs: string[];
  onClose: () => void;
}) {
  const [project, setProject] = useState(fixedProject?.slug ?? projects[0].slug);
  const [prompt, setPrompt] = useState("");
  const [images, setImages] = useState<PastedImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const imagesRef = useRef<PastedImage[]>([]);
  imagesRef.current = images;

  const addFiles = useCallback(async (files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    const loaded = await Promise.all(
      imageFiles.map(async (file) => ({
        id: crypto.randomUUID(),
        name: file.name || undefined,
        mimeType: file.type || "image/png",
        data: new Uint8Array(await file.arrayBuffer()),
        previewUrl: URL.createObjectURL(file),
      })),
    );
    setImages((prev) => [...prev, ...loaded]);
  }, []);

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
  };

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
      void addFiles(fallback);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
    };
  }, [addFiles, onClose]);

  useEffect(() => {
    return () => {
      for (const img of imagesRef.current) URL.revokeObjectURL(img.previewUrl);
    };
  }, []);

  const onDragOver = (event: DragEvent) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    setDragging(true);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void addFiles(Array.from(event.dataTransfer.files));
  };

  const submit = useCallback(async () => {
    if (!prompt.trim() || submitting) return;
    setSubmitting(true);
    try {
      const payload: TaskImage[] = images.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
      await window.mdless.createTask(fixedProject?.slug ?? project, prompt.trim(), payload.length > 0 ? payload : undefined);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }, [fixedProject, images, onClose, project, prompt, submitting]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    await submit();
  };

  const mod = window.mdless.platform === "darwin" ? "⌘" : "Ctrl+";

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form
        className={`dialog ${dragging ? "is-dragging" : ""}`}
        onMouseDown={(event) => event.stopPropagation()}
        onDragOver={onDragOver}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onSubmit={create}
      >
        <div className="dialog-head">
          {fixedProject ? (
            <span className="dialog-project">
              <span
                className="proj-dot"
                style={{
                  background: fixedProject.slug === NO_PROJECT_SLUG ? "var(--muted)" : projectColor(fixedProject.slug, slugs),
                }}
              />
              {fixedProject.name}
            </span>
          ) : (
            <select value={project} onChange={(event) => setProject(event.target.value)}>
              {projects.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <span className="dialog-arrow">›</span>
          <span className="dialog-kind">New task</span>
        </div>
        <textarea
          autoFocus
          rows={4}
          className="dialog-prompt"
          placeholder="Describe what should change… An agent will write the title and implementation plan."
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
        />
        {images.length > 0 && (
          <div className="dialog-images">
            {images.map((img, i) => (
              <div key={img.id} className="dialog-thumb">
                <img src={img.previewUrl} alt={img.name ?? `Image ${i + 1}`} />
                <button
                  type="button"
                  className="dialog-thumb-rm"
                  title="Remove image"
                  onClick={() => removeImage(img.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="dialog-foot">
          <span className="ob-hint">
            {mod}V to paste images
          </span>
          <button className="btn btn-dark" title={`Create task (${mod}↵)`} disabled={!prompt.trim() || submitting}>
            {submitting ? (
              "Starting..."
            ) : (
              <>
                Create task <kbd className="btn-kbd">{mod}↵</kbd>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
