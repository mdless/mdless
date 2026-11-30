import { useEffect, useState } from "react";
import type { Plan, PlanningStatus, PrDetails } from "../../shared/api";
import { SpinnerIcon } from "./icons";
import { MarkdownDoc } from "./MarkdownDoc";

type Props = {
  url: string;
  plan?: Plan | null;
  planningState?: PlanningStatus | null;
  backLabel: string;
  onBack: () => void;
};

export function PrView({ url, plan = null, planningState = null, backLabel, onBack }: Props) {
  const [pr, setPr] = useState<PrDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setPr(null);
    setError(null);
    window.mdless
      .readPr(url)
      .then((data) => {
        if (active) setPr(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [url]);

  const num = url.match(/\/pull\/(\d+)/)?.[1];
  const label = num ? `PR #${num}` : "Pull Request";
  const isRunning = planningState?.status === "running";
  const isMerging = isRunning && planningState?.kind === "merge";
  const isError = planningState?.status === "error" && planningState.kind === "merge";
  const canMerge = Boolean(plan && (plan.status === "review" || plan.status === "shipping") && plan.pr && !isRunning);

  return (
    <main className="main">
      <div className="top">
        <div className="crumb">
          <button className="back-btn" onClick={onBack}>
            ← {backLabel}
          </button>
          <span>/</span>
          <b className="ellipsis">{label}</b>
        </div>
        {canMerge && plan && (
          <div className="plan-actions">
            <button
              className="btn btn-merge"
              onClick={() => void window.mdless.mergeTask(plan.file)}
              title="Ask the agent to check, resolve conflicts if needed, and merge this PR"
            >
              Merge
            </button>
          </div>
        )}
      </div>

      {isMerging && planningState && (
        <div className="plan-banner plan-banner-merge">
          <SpinnerIcon color="#0070f3" />
          <span>
            <b>Shipping your task</b> · {planningState.detail}
          </span>
        </div>
      )}

      {isError && planningState && plan && (
        <div className="plan-banner plan-banner-err">
          <span>
            <b>Merge failed:</b> {planningState.detail}
          </span>
          <button className="btn" onClick={() => void window.mdless.mergeTask(plan.file)}>
            Retry
          </button>
        </div>
      )}

      <div className="scroll">
        <article className="plan-doc">
          {error ? (
            <p className="confirm-copy">Could not load PR description: {error}</p>
          ) : pr === null ? (
            <div className="pr-loading">
              <SpinnerIcon color="var(--sky-fg)" />
              <span>Loading description…</span>
            </div>
          ) : pr.body.trim() ? (
            <MarkdownDoc markdown={pr.body} />
          ) : (
            <p className="confirm-copy">No description.</p>
          )}
          {canMerge && plan && (
            <div className="plan-cta">
              <button
                className="btn btn-merge"
                onClick={() => void window.mdless.mergeTask(plan.file)}
                title="Ask the agent to check, resolve conflicts if needed, and merge this PR"
              >
                Merge
              </button>
            </div>
          )}
        </article>
      </div>
    </main>
  );
}
