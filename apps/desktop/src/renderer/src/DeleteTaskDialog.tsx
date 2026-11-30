import { useEffect, useState } from "react";
import type { Plan } from "../../shared/api";

type Props = {
  plan: Plan;
  isRunning: boolean;
  onClose: () => void;
  onDeleted?: () => void;
};

// Asks before deleting a task. Deleting removes the plan and its agent log from
// ~/.mdless and stops its agent. The repository and the worktree stay.
export function DeleteTaskDialog({ plan, isRunning, onClose, onDeleted }: Props) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleting, onClose]);

  const confirm = async () => {
    setDeleting(true);
    setError(null);
    // A window started before deletePlan existed still has the old preload.
    if (typeof window.mdless.deletePlan !== "function") {
      setError("App is out of date. Restart mdless.");
      setDeleting(false);
      return;
    }
    try {
      await window.mdless.deletePlan(plan.file);
      onClose();
      onDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  return (
    <div className="overlay" onClick={() => !deleting && onClose()}>
      <div className="dialog confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>Delete {plan.title}?</h3>
        <p className="confirm-copy">
          This deletes the task and its agent activity from <code>~/.mdless</code>. Your repository and worktree are not
          touched.
        </p>
        {isRunning && <p className="confirm-copy confirm-warn">An agent is working on this task. It will be stopped.</p>}
        {error && <p className="confirm-copy confirm-warn">{error}</p>}
        <div className="dialog-foot">
          <button className="btn" disabled={deleting} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-danger" disabled={deleting} onClick={confirm}>
            {deleting ? "Deleting..." : "Delete task"}
          </button>
        </div>
      </div>
    </div>
  );
}
