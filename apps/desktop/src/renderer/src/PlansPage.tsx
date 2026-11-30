import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Plan, PlanImage, PlanningStatus, Project } from "../../shared/api";
import { NO_PROJECT, NO_PROJECT_SLUG, STATUSES, STATUS_HINTS, STATUS_LABELS, age, projectColor, type Status } from "./format";
import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { ProgressRing, SpinnerIcon, StatusIcon } from "./icons";

type Props = {
  projects: Project[];
  project: Project | null;
  plans: Plan[];
  planning: Record<string, PlanningStatus>;
  onOpenPlan: (plan: Plan) => void;
  onOpenPr: (url: string) => void;
};

export function PlansPage({ projects, project, plans, planning, onOpenPlan, onOpenPr }: Props) {
  const [collapsed, setCollapsed] = useState<Set<Status>>(new Set(["done"]));
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<{ plan: Plan; x: number; y: number } | null>(null);
  const [deleting, setDeleting] = useState<Plan | null>(null);
  const names = new Map<string, string>([
    [NO_PROJECT_SLUG, NO_PROJECT.name],
    ...projects.map((p): [string, string] => [p.slug, p.name]),
  ]);
  const slugs = projects.map((p) => p.slug);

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
        <button className="btn btn-dark" onClick={() => setCreating(true)}>
          + New task
        </button>
      </div>

      <div className="scroll">
        {plans.length === 0 ? (
          <EmptyState onCreate={() => setCreating(true)} />
        ) : (
          STATUSES.map((status) => {
            const group = plans.filter((plan) => plan.status === status);
            const isCollapsed = collapsed.has(status) || group.length === 0;
            return (
              <section key={status}>
                <button className="group-h" onClick={() => toggle(status)}>
                  <span className="chev">{isCollapsed ? "▸" : "▾"}</span>
                  <StatusIcon status={status} />
                  {STATUS_LABELS[status]} <span className="n">{group.length}</span>
                  {STATUS_HINTS[status] && <span className="hint">{STATUS_HINTS[status]}</span>}
                </button>
                {!isCollapsed &&
                  group.map((plan) => (
                    <TaskRow
                      key={plan.file}
                      plan={plan}
                      planningState={planning[plan.file] ?? null}
                      projectName={project ? null : (names.get(plan.project) ?? plan.project)}
                      color={plan.project === NO_PROJECT_SLUG ? "var(--muted)" : projectColor(plan.project, slugs)}
                      onOpen={() => onOpenPlan(plan)}
                      onOpenPr={onOpenPr}
                      onContextMenu={(x, y) =>
                        setMenu({
                          plan,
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
            onClick={() => {
              const plan = menu.plan;
              setMenu(null);
              onOpenPlan(plan);
            }}
          >
            Open task
          </button>
          <div className="ctx-sep" />
          <button
            className="danger"
            onClick={() => {
              setDeleting(menu.plan);
              setMenu(null);
            }}
          >
            Delete task
          </button>
        </div>
      )}

      {deleting && (
        <DeleteTaskDialog
          plan={deleting}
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
  plan,
  planningState,
  projectName,
  color,
  onOpen,
  onOpenPr,
  onContextMenu,
}: {
  plan: Plan;
  planningState: PlanningStatus | null;
  projectName: string | null;
  color: string;
  onOpen: () => void;
  onOpenPr: (url: string) => void;
  onContextMenu: (x: number, y: number) => void;
}) {
  const isRunning = planningState?.status === "running";
  const isBuilding = isRunning && planningState.kind === "build";
  const isError = planningState?.status === "error";
  const canLaunch = plan.status === "plan" && plan.tasksTotal > 0 && !isRunning;

  return (
    <div
      className={`row ${isRunning ? "is-planning" : ""}`}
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
      title={plan.file}
    >
      {isRunning ? <SpinnerIcon color={isBuilding ? "#d97706" : "#7c3aed"} /> : <StatusIcon status={plan.status} />}
      <div className="title-wrap">
        {projectName && (
          <span className="proj-tag">
            <span className="proj-dot" style={{ background: color }} />
            {projectName}
          </span>
        )}
        <span className="title">{plan.title}</span>
      </div>
      <div className="meta">
        {isRunning && (
          <span className={`pill ${isBuilding ? "pill-building" : "pill-planning"}`}>{planningState.detail}</span>
        )}
        {isError && (
          <span className="pill pill-error" title={planningState.detail}>
            {planningState.kind === "build" ? "Build failed" : "Plan failed"}
          </span>
        )}
        {plan.pr && (
          <button
            className="pill pill-link"
            onClick={(e) => {
              e.stopPropagation();
              if (e.metaKey || e.ctrlKey) void window.mdless.openExternal(plan.pr!);
              else onOpenPr(plan.pr!);
            }}
            title={`View PR description (${window.mdless.platform === "darwin" ? "⌘" : "Ctrl+"}+click to open on GitHub)`}
          >
            {prLabel(plan.pr)}
          </button>
        )}
        {!isRunning && plan.phases.length > 1 && <span className="pill">{plan.phases.length} phases</span>}
        {!isRunning && plan.tasksTotal > 0 && (
          <span className="pill">
            <ProgressRing done={plan.tasksDone} total={plan.tasksTotal} />
            {plan.tasksDone}/{plan.tasksTotal}
          </span>
        )}
        {canLaunch && (
          <button
            className="btn-launch"
            onClick={(e) => {
              e.stopPropagation();
              void window.mdless.launchBuild(plan.file);
            }}
            title="Let the agent build this task and open it for review"
          >
            Launch
          </button>
        )}
        {!isRunning && !canLaunch && plan.source && <span className="pill">{plan.source}</span>}
        <span className="age">{age(plan.updatedAt)}</span>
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

type PastedImage = PlanImage & { id: string; previewUrl: string };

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
      const payload: PlanImage[] = images.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
      await window.mdless.createPlan(fixedProject?.slug ?? project, prompt.trim(), payload.length > 0 ? payload : undefined);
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
