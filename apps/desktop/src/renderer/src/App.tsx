import { useCallback, useEffect, useState } from "react";
import type { Plan, Project } from "../../shared/api";
import { Onboarding } from "./Onboarding";
import { PlansPage } from "./PlansPage";
import { PlanView } from "./PlanView";
import { Sidebar } from "./Sidebar";

export function App() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [openPlanFile, setOpenPlanFile] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const reload = useCallback(async () => {
    const [nextProjects, nextPlans] = await Promise.all([window.mdless.listProjects(), window.mdless.listPlans()]);
    setProjects(nextProjects);
    setPlans(nextPlans);
  }, []);

  useEffect(() => {
    reload();
    return window.mdless.onChange(reload);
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
    await reload();
  };

  const project = projects.find((p) => p.slug === selected) ?? null;
  const openPlan = openPlanFile ? (plans.find((p) => p.file === openPlanFile) ?? null) : null;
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
        }}
        onAdd={() => setAdding(true)}
        onRemove={remove}
      />
      {openPlan ? (
        <PlanView
          plan={openPlan}
          project={projects.find((p) => p.slug === openPlan.project) ?? null}
          slugs={slugs}
          onBack={() => setOpenPlanFile(null)}
        />
      ) : (
        <PlansPage
          projects={projects}
          project={project}
          plans={project ? plans.filter((p) => p.project === project.slug) : plans}
          onOpenPlan={(plan) => setOpenPlanFile(plan.file)}
        />
      )}
    </div>
  );
}
