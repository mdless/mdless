import type { Plan, Project } from "../../shared/api";
import { projectColor } from "./format";
import logo from "./assets/logo.png";
import { PlansIcon, PlusIcon } from "./icons";

type Props = {
  projects: Project[];
  plans: Plan[];
  selected: string | null;
  onSelect: (slug: string | null) => void;
  onAdd: () => void;
};

export function Sidebar({ projects, plans, selected, onSelect, onAdd }: Props) {
  const slugs = projects.map((p) => p.slug);
  const open = (slug: string | null) => plans.filter((p) => p.status !== "done" && (slug === null || p.project === slug)).length;

  return (
    <aside className="side">
      <div className="ws">
        <img className="ws-logo" src={logo} alt="mdless" />
      </div>
      <nav className="nav">
        <button className={selected === null ? "on" : ""} onClick={() => onSelect(null)}>
          <PlansIcon />
          All plans
          <span className="count">{open(null) || ""}</span>
        </button>
      </nav>
      <div className="side-label">
        Projects
        <button className="side-add" title="Add projects" onClick={onAdd}>
          <PlusIcon />
        </button>
      </div>
      <nav className="nav">
        {projects.map((project) => (
          <button
            key={project.slug}
            className={selected === project.slug ? "on" : ""}
            onClick={() => onSelect(project.slug)}
            title={project.path}
          >
            <span className="proj-dot" style={{ background: projectColor(project.slug, slugs) }} />
            <span className="ellipsis">{project.name}</span>
            <span className="count">{open(project.slug) || ""}</span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
