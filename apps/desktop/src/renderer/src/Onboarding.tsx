import { useEffect, useMemo, useState } from "react";
import type { FoundRepo, Project } from "../../shared/api";
import mark from "./assets/mark.png";
import { age, tildify } from "./format";

type Props = {
  existing: Project[];
  onDone: () => void;
  onCancel?: () => void;
};

// Finds the git repositories on this computer and lets the user pick the
// projects to add to mdless. Shown on the first start, and from "Add projects".
export function Onboarding({ existing, onDone, onCancel }: Props) {
  const [repos, setRepos] = useState<FoundRepo[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    window.mdless.findRepos().then(setRepos);
  }, []);

  const added = useMemo(() => new Set(existing.map((p) => p.path)), [existing]);
  const visible = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (repos ?? []).filter((repo) => {
      const text = `${repo.name} ${tildify(repo.path)} ${repo.github ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [repos, query]);

  const toggle = (path: string) => {
    const next = new Set(picked);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setPicked(next);
  };

  const add = async () => {
    setSaving(true);
    await window.mdless.addProjects([...picked]);
    onDone();
  };

  return (
    <div className="onboarding">
      <div className="ob-card">
        <div className="ob-head">
          <img className="ob-logo" src={mark} alt="mdless" />
          <h1>{existing.length === 0 ? "Welcome to mdless" : "Add projects"}</h1>
          <p>
            Pick the projects you want to plan with mdless. Their plans live in <code>~/.mdless</code>, not in the
            repositories, so nothing changes in your code.
          </p>
        </div>

        <div className="ob-search">
          <input
            autoFocus
            placeholder={repos ? `Search ${repos.length} repositories` : "Looking for git repositories..."}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        <div className="ob-list">
          {repos === null && <div className="ob-empty">Looking for git repositories in your home folder...</div>}
          {repos !== null && visible.length === 0 && <div className="ob-empty">No repository matches.</div>}
          {visible.map((repo) => {
            const isAdded = added.has(repo.path);
            const slash = repo.github?.indexOf("/") ?? -1;
            const owner = slash > 0 ? repo.github!.slice(0, slash + 1) : null;
            const title = slash > 0 ? repo.github!.slice(slash + 1) : repo.name;
            return (
              <label key={repo.path} className={`ob-row ${isAdded ? "is-added" : ""}`}>
                <input
                  type="checkbox"
                  disabled={isAdded}
                  checked={isAdded || picked.has(repo.path)}
                  onChange={() => toggle(repo.path)}
                />
                <div className="ob-repo">
                  <div className="ob-name ellipsis">
                    {owner && <span className="ob-owner">{owner}</span>}
                    {title}
                  </div>
                  <div className="ob-path">{tildify(repo.path)}</div>
                </div>
                <span className="age">{isAdded ? "added" : repo.lastActivity ? age(repo.lastActivity) : ""}</span>
              </label>
            );
          })}
        </div>

        <div className="ob-foot">
          {onCancel ? (
            <button className="btn" onClick={onCancel}>
              Cancel
            </button>
          ) : (
            <span className="ob-hint">You can add more projects later.</span>
          )}
          <button className="btn btn-dark" disabled={picked.size === 0 || saving} onClick={add}>
            {picked.size === 0 ? "Pick projects" : `Add ${picked.size} project${picked.size > 1 ? "s" : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
