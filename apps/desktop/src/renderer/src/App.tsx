import { useCallback, useEffect, useState } from "react";
import type { Task, PlanningStatus, Project, Theme } from "../../shared/api";
import { NO_PROJECT, NO_PROJECT_SLUG } from "./format";
import { Onboarding } from "./Onboarding";
import { TasksPage } from "./TasksPage";
import { TaskView } from "./TaskView";
import { PrView } from "./PrView";
import { Sidebar } from "./Sidebar";
import { SourcesDialog } from "./SourcesDialog";

export function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [planning, setPlanning] = useState<Record<string, PlanningStatus>>({});
  const [renaming, setRenaming] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [openTaskFile, setOpenTaskFile] = useState<string | null>(null);
  const [openPrUrl, setOpenPrUrl] = useState<string | null>(null);
  const [sourcesProjectSlug, setSourcesProjectSlug] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");

  const regenerateTitle = useCallback(async (file: string) => {
    if (typeof window.mdless.regenerateTitle !== "function") return;
    setRenaming((prev) => {
      if (prev.has(file)) return prev;
      const next = new Set(prev);
      next.add(file);
      return next;
    });
    try {
      await window.mdless.regenerateTitle(file);
    } finally {
      setRenaming((prev) => {
        if (!prev.has(file)) return prev;
        const next = new Set(prev);
        next.delete(file);
        return next;
      });
    }
  }, []);

  const reload = useCallback(async () => {
    const [nextProjects, nextTasks, nextPlanning] = await Promise.all([
      window.mdless.listProjects(),
      window.mdless.listTasks(),
      window.mdless.listPlanning(),
    ]);
    setProjects(nextProjects);
    setTasks(nextTasks);
    setPlanning(nextPlanning);
  }, []);

  useEffect(() => {
    window.mdless.getTheme().then(setTheme);
  }, []);

  // The main process switches nativeTheme, and the CSS follows prefers-color-scheme.
  const changeTheme = (next: Theme) => {
    setTheme(next);
    void window.mdless.setTheme(next);
  };

  useEffect(() => {
    reload();
    const stopFiles = window.mdless.onChange(reload);
    const stopPlanning = window.mdless.onPlanningChange(setPlanning);
    return () => {
      stopFiles();
      stopPlanning();
    };
  }, [reload]);

  if (projects === null) return null;

  if (projects.length === 0 || adding) {
    return (
      <Onboarding
        existing={projects}
        onCancel={projects.length > 0 ? () => setAdding(false) : undefined}
        onDone={async () => {
          setAdding(false);
          await reload();
        }}
      />
    );
  }

  const remove = async (slug: string) => {
    await window.mdless.removeProject(slug);
    if (selected === slug) setSelected(null);
    setOpenTaskFile(null);
    setOpenPrUrl(null);
    await reload();
  };

  const project =
    selected === NO_PROJECT_SLUG ? NO_PROJECT : (projects.find((p) => p.slug === selected) ?? null);
  const openTask = openTaskFile ? (tasks.find((p) => p.file === openTaskFile) ?? null) : null;
  const openTaskProject = openTask
    ? openTask.project === NO_PROJECT_SLUG
      ? NO_PROJECT
      : (projects.find((p) => p.slug === openTask.project) ?? null)
    : null;
  const openPrTask = openPrUrl ? (openTask ?? tasks.find((p) => p.pr === openPrUrl) ?? null) : null;
  const sourcesProject = sourcesProjectSlug ? (projects.find((p) => p.slug === sourcesProjectSlug) ?? null) : null;
  const slugs = projects.map((p) => p.slug);

  return (
    <div className="app">
      <Sidebar
        projects={projects}
        tasks={tasks}
        selected={project?.slug ?? null}
        onSelect={(slug) => {
          setSelected(slug);
          setOpenTaskFile(null);
          setOpenPrUrl(null);
        }}
        onAdd={() => setAdding(true)}
        onConfigureSources={(proj) => setSourcesProjectSlug(proj.slug)}
        onRemove={remove}
        theme={theme}
        onThemeChange={changeTheme}
      />
      {openPrUrl ? (
        <PrView
          url={openPrUrl}
          task={openPrTask}
          planningState={openPrTask ? (planning[openPrTask.file] ?? null) : null}
          backLabel={openTask ? openTask.title : "Tasks"}
          onBack={() => setOpenPrUrl(null)}
        />
      ) : openTask ? (
        <TaskView
          task={openTask}
          project={openTaskProject}
          slugs={slugs}
          planningState={planning[openTask.file] ?? null}
          isRenaming={renaming.has(openTask.file)}
          onOpenPr={(url) => setOpenPrUrl(url)}
          onBack={() => setOpenTaskFile(null)}
          onDeleted={() => setOpenTaskFile(null)}
        />
      ) : (
        <TasksPage
          projects={projects}
          project={project}
          tasks={project ? tasks.filter((p) => p.project === project.slug) : tasks}
          planning={planning}
          renaming={renaming}
          onRegenerateTitle={regenerateTitle}
          onOpenSources={
            project && project.slug !== NO_PROJECT_SLUG ? () => setSourcesProjectSlug(project.slug) : undefined
          }
          onOpenTask={(task) => setOpenTaskFile(task.file)}
          onOpenPr={(url) => setOpenPrUrl(url)}
        />
      )}
      {sourcesProject && (
        <SourcesDialog
          project={sourcesProject}
          slugs={slugs}
          onClose={() => setSourcesProjectSlug(null)}
          onSaved={reload}
        />
      )}
    </div>
  );
}
