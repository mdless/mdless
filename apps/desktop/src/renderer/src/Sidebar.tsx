import { useEffect, useState, type ComponentType } from "react";
import type { Plan, Project, Theme } from "../../shared/api";
import { NO_PROJECT_SLUG, projectColor } from "./format";
import logo from "./assets/logo.png";
import { MonitorIcon, MoonIcon, PlansIcon, PlusIcon, SunIcon, TerminalIcon } from "./icons";

type Props = {
  projects: Project[];
  plans: Plan[];
  selected: string | null;
  onSelect: (slug: string | null) => void;
  onAdd: () => void;
  onConfigureSources: (project: Project) => void;
  onRemove: (slug: string) => Promise<void>;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
};

const THEME_OPTIONS: { value: Theme; label: string; Icon: ComponentType }[] = [
  { value: "system", label: "System", Icon: MonitorIcon },
  { value: "light", label: "Light", Icon: SunIcon },
  { value: "dark", label: "Dark", Icon: MoonIcon },
];

type MenuState = { project: Project; x: number; y: number };

export function Sidebar({ projects, plans, selected, onSelect, onAdd, onConfigureSources, onRemove, theme, onThemeChange }: Props) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirming, setConfirming] = useState<Project | null>(null);
  const [removing, setRemoving] = useState(false);

  const slugs = projects.map((p) => p.slug);
  const open = (slug: string | null) => plans.filter((p) => p.status !== "done" && (slug === null || p.project === slug)).length;
  const totalPlans = (slug: string) => plans.filter((p) => p.project === slug).length;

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

  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !removing) setConfirming(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, removing]);

  const handleRemoveClick = async (project: Project) => {
    setMenu(null);
    if (totalPlans(project.slug) > 0) {
      setConfirming(project);
      return;
    }
    await onRemove(project.slug);
  };

  const confirmRemove = async () => {
    if (!confirming) return;
    setRemoving(true);
    try {
      await onRemove(confirming.slug);
      setConfirming(null);
    } finally {
      setRemoving(false);
    }
  };

  const confirmPlanCount = confirming ? totalPlans(confirming.slug) : 0;

  return (
    <aside className="side">
      <div className="ws">
        <img className="ws-logo" src={logo} alt="mdless" />
      </div>
      <nav className="nav">
        <button className={selected === null ? "on" : ""} onClick={() => onSelect(null)}>
          <PlansIcon />
          All tasks
          <span className="count">{open(null) || ""}</span>
        </button>
        <button
          className={selected === NO_PROJECT_SLUG ? "on" : ""}
          onClick={() => onSelect(NO_PROJECT_SLUG)}
          title="General machine tasks (~/)"
        >
          <TerminalIcon />
          No project
          <span className="count">{open(NO_PROJECT_SLUG) || ""}</span>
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
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({
                project,
                x: Math.min(e.clientX, window.innerWidth - 188),
                y: Math.min(e.clientY, window.innerHeight - 132),
              });
            }}
            title={project.path}
          >
            <span className="proj-dot" style={{ background: projectColor(project.slug, slugs) }} />
            <span className="ellipsis">{project.name}</span>
            <span className="count">{open(project.slug) || ""}</span>
          </button>
        ))}
      </nav>

      <div className="side-foot">
        <div className="theme-seg" role="radiogroup" aria-label="Theme">
          {THEME_OPTIONS.map(({ value, label, Icon }) => (
            <button
              key={value}
              role="radio"
              aria-checked={theme === value}
              aria-label={label}
              title={label}
              className={theme === value ? "on" : ""}
              onClick={() => onThemeChange(value)}
            >
              <Icon />
            </button>
          ))}
        </div>
      </div>

      {menu && (
        <div
          className="ctx-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const path = menu.project.path;
              setMenu(null);
              window.mdless.openFile(path);
            }}
          >
            Open folder
          </button>
          <button
            onClick={() => {
              const target = menu.project;
              setMenu(null);
              onConfigureSources(target);
            }}
          >
            Sources…
          </button>
          <div className="ctx-sep" />
          <button className="danger" onClick={() => handleRemoveClick(menu.project)}>
            Remove project
          </button>
        </div>
      )}

      {confirming && (
        <div className="overlay" onClick={() => !removing && setConfirming(null)}>
          <div className="dialog confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <h3>Remove {confirming.name}?</h3>
            <p className="confirm-copy">
              This removes the project and its {confirmPlanCount} {confirmPlanCount === 1 ? "task" : "tasks"} from{" "}
              <code>~/.mdless</code>. Your repository on disk is not touched.
            </p>
            <div className="dialog-foot">
              <button className="btn" disabled={removing} onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" disabled={removing} onClick={confirmRemove}>
                {removing ? "Removing..." : "Remove project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
