import { useEffect, useState, type FormEvent } from "react";
import type { Project, SourceKind } from "../../shared/api";
import { SOURCE_OPTIONS, enabledProjectSources, projectColor } from "./format";

type Props = {
  project: Project;
  slugs: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
};

export function SourcesDialog({ project, slugs, onClose, onSaved }: Props) {
  const [selected, setSelected] = useState<Set<SourceKind>>(() => new Set(enabledProjectSources(project)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const toggle = (id: SourceKind) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const nextSources = SOURCE_OPTIONS.map((o) => o.id).filter((id) => selected.has(id));
      await window.mdless.updateProjectSources(project.slug, nextSources);
      if (nextSources.length > 0) {
        const result = await window.mdless.syncSources(project.slug);
        await onSaved();
        if (result.errors.length > 0) {
          setError(result.errors.map((err) => `${err.source}: ${err.message}`).join(" · "));
          return;
        }
      } else {
        await onSaved();
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={() => !saving && onClose()}>
      <form className="dialog sources-dialog" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="dialog-head">
          <span className="dialog-project">
            <span className="proj-dot" style={{ background: projectColor(project.slug, slugs) }} />
            {project.name}
          </span>
          <span className="dialog-arrow">›</span>
          <span className="dialog-kind">Sources</span>
        </div>

        <p className="confirm-copy">
          Pick which trackers Claude should sync into <b>Backlog</b>. Uses your existing Claude tools and MCP
          connections — no tokens needed here.
        </p>

        <div className="sources-list">
          {SOURCE_OPTIONS.map((opt) => {
            const on = selected.has(opt.id);
            const subtitle =
              opt.id === "github" && project.github ? `Open issues from ${project.github}` : opt.description;
            return (
              <label key={opt.id} className="sources-card sources-card-row">
                <div>
                  <div className="sources-name">{opt.name}</div>
                  <div className="sources-sub">{subtitle}</div>
                </div>
                <span className="toggle">
                  <input type="checkbox" checked={on} disabled={saving} onChange={() => toggle(opt.id)} />
                  <span className="toggle-track" />
                </span>
              </label>
            );
          })}
        </div>

        {error && <p className="confirm-copy confirm-warn">{error}</p>}

        <div className="dialog-foot">
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-dark" disabled={saving}>
            {saving ? "Syncing…" : selected.size > 0 ? "Save & sync" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
