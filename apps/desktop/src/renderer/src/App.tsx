import { useCallback, useEffect, useState } from "react";
import type { Plan, PlanningStatus, Project, Theme } from "../../shared/api";
import { NO_PROJECT, NO_PROJECT_SLUG } from "./format";
import { Onboarding } from "./Onboarding";
import { PlansPage } from "./PlansPage";
import { PlanView } from "./PlanView";
import { PrView } from "./PrView";
import { Sidebar } from "./Sidebar";
import { SourcesDialog } from "./SourcesDialog";

export function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planning, setPlanning] = useState<Record<string, PlanningStatus>>({});
  const [renaming, setRenaming] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [openPlanFile, setOpenPlanFile] = useState<string | null>(null);
  const [openPrUrl, setOpenPrUrl] = useState<string | null>(null);
  const [sourcesProjectSlug, setSourcesProjectSlug] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [theme, setTheme] = useState<Theme>("system");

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
    const [nextProjects, nextPlans, nextPlanning] = await Promise.all([
      window.mdless.listProjects(),
      window.mdless.listPlans(),
      window.mdless.listPlanning(),
    ]);
    setProjects(nextProjects);
    setPlans(nextPlans);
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
    setOpenPlanFile(null);
    setOpenPrUrl(null);
    await reload();
  };

  const project =
    selected === NO_PROJECT_SLUG ? NO_PROJECT : (projects.find((p) => p.slug === selected) ?? null);
  const openPlan = openPlanFile ? (plans.find((p) => p.file === openPlanFile) ?? null) : null;
  const openPlanProject = openPlan
    ? openPlan.project === NO_PROJECT_SLUG
      ? NO_PROJECT
      : (projects.find((p) => p.slug === openPlan.project) ?? null)
    : null;
  const openPrPlan = openPrUrl ? (openPlan ?? plans.find((p) => p.pr === openPrUrl) ?? null) : null;
  const sourcesProject = sourcesProjectSlug ? (projects.find((p) => p.slug === sourcesProjectSlug) ?? null) : null;
  const slugs = projects.map((p) => p.slug);

  return (
    <div className="app">
      <Sidebar
        projects={projects}
        plans={plans}
        selected={project?.slug ?? null}
        onSelect={(slug) => {
          setSelected(slug);
          setOpenPlanFile(null);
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
          plan={openPrPlan}
          planningState={openPrPlan ? (planning[openPrPlan.file] ?? null) : null}
          backLabel={openPlan ? openPlan.title : "Tasks"}
          onBack={() => setOpenPrUrl(null)}
        />
      ) : openPlan ? (
        <PlanView
          plan={openPlan}
          project={openPlanProject}
          slugs={slugs}
          planningState={planning[openPlan.file] ?? null}
          isRenaming={renaming.has(openPlan.file)}
          onOpenPr={(url) => setOpenPrUrl(url)}
          onBack={() => setOpenPlanFile(null)}
          onDeleted={() => setOpenPlanFile(null)}
        />
      ) : (
        <PlansPage
          projects={projects}
          project={project}
          plans={project ? plans.filter((p) => p.project === project.slug) : plans}
          planning={planning}
          renaming={renaming}
          onRegenerateTitle={regenerateTitle}
          onOpenSources={
            project && project.slug !== NO_PROJECT_SLUG ? () => setSourcesProjectSlug(project.slug) : undefined
          }
          onOpenPlan={(plan) => setOpenPlanFile(plan.file)}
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
