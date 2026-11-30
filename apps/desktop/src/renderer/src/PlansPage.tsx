import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Plan, PlanImage, Project } from "../../shared/api";
import { STATUSES, STATUS_HINTS, STATUS_LABELS, age, projectColor, type Status } from "./format";
import { ProgressRing, StatusIcon } from "./icons";

type Props = {
  projects: Project[];
  project: Project | null;
  plans: Plan[];
  onOpenPlan: (plan: Plan) => void;
};

export function PlansPage({ projects, project, plans, onOpenPlan }: Props) {
  const [collapsed, setCollapsed] = useState<Set<Status>>(new Set(["done"]));
  const [creating, setCreating] = useState(false);
  const names = new Map(projects.map((p) => [p.slug, p.name]));
  const slugs = projects.map((p) => p.slug);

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
          <b>Plans</b>
        </div>
        <button className="btn btn-dark" onClick={() => setCreating(true)}>
          + New plan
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
                    <PlanRow
                      key={plan.file}
                      plan={plan}
                      projectName={project ? null : (names.get(plan.project) ?? plan.project)}
                      color={projectColor(plan.project, slugs)}
                      onOpen={() => onOpenPlan(plan)}
                    />
                  ))}
              </section>
            );
          })
        )}
      </div>

      {creating && (
        <NewPlanDialog
          projects={projects}
          fixedProject={project ?? (projects.length === 1 ? projects[0] : null)}
          slugs={slugs}
          onClose={() => setCreating(false)}
        />
      )}
    </main>
  );
}

function PlanRow({ plan, projectName, color, onOpen }: { plan: Plan; projectName: string | null; color: string; onOpen: () => void }) {
  return (
    <button className="row" onClick={onOpen} title={plan.file}>
      <StatusIcon status={plan.status} />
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
        {plan.phases.length > 1 && <span className="pill">{plan.phases.length} phases</span>}
        {plan.tasksTotal > 0 && (
          <span className="pill">
            <ProgressRing done={plan.tasksDone} total={plan.tasksTotal} />
            {plan.tasksDone}/{plan.tasksTotal}
          </span>
        )}
        {plan.source && <span className="pill">{plan.source}</span>}
        <span className="age">{age(plan.updatedAt)}</span>
      </div>
    </button>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <StatusIcon status="backlog" />
      </div>
      <h2>No plans yet</h2>
      <p>
        A plan is a Markdown file: a title, phases as <code>##</code> headings, and tasks as checkboxes. mdless shows
        each plan in the stage set by <code>status</code> in its front matter.
      </p>
      <button className="btn btn-dark" onClick={onCreate}>
        + New plan
      </button>
    </div>
  );
}

type PastedImage = PlanImage & { id: string; previewUrl: string };

function NewPlanDialog({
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
  const [title, setTitle] = useState("");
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

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const payload: PlanImage[] = images.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
      await window.mdless.createPlan(fixedProject?.slug ?? project, title.trim(), payload.length > 0 ? payload : undefined);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const shortcut = window.mdless.platform === "darwin" ? "⌘V" : "Ctrl+V";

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
              <span className="proj-dot" style={{ background: projectColor(fixedProject.slug, slugs) }} />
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
          <span className="dialog-kind">New plan</span>
        </div>
        <input
          autoFocus
          className="dialog-title"
          placeholder="What should change?"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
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
            {shortcut} to paste or drop images · Added to Backlog.
          </span>
          <button className="btn btn-dark" disabled={!title.trim() || submitting}>
            {submitting ? "Creating..." : "Create plan"}
          </button>
        </div>
      </form>
    </div>
  );
}
