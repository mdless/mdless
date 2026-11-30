import { useState, type FormEvent } from "react";
import type { Plan, Project } from "../../shared/api";
import { STATUSES, STATUS_HINTS, STATUS_LABELS, age, projectColor, type Status } from "./format";
import { ProgressRing, StatusIcon } from "./icons";

type Props = {
  projects: Project[];
  project: Project | null;
  plans: Plan[];
};

export function PlansPage({ projects, project, plans }: Props) {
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

function PlanRow({ plan, projectName, color }: { plan: Plan; projectName: string | null; color: string }) {
  return (
    <button className="row" onClick={() => window.mdless.openFile(plan.file)} title={plan.file}>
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

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    const file = await window.mdless.createPlan(fixedProject?.slug ?? project, title.trim());
    onClose();
    await window.mdless.openFile(file);
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="dialog" onMouseDown={(event) => event.stopPropagation()} onSubmit={create}>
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
          onKeyDown={(event) => event.key === "Escape" && onClose()}
        />
        <div className="dialog-foot">
          <span className="ob-hint">Opens the Markdown file in your editor.</span>
          <button className="btn btn-dark" disabled={!title.trim()}>
            Create plan
          </button>
        </div>
      </form>
    </div>
  );
}
