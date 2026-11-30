import { useEffect, useState } from "react";
import type { PrDetails } from "../../shared/api";
import { SpinnerIcon } from "./icons";
import { MarkdownDoc } from "./MarkdownDoc";

type Props = {
  url: string;
  backLabel: string;
  onBack: () => void;
};

export function PrView({ url, backLabel, onBack }: Props) {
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

  return (
    <main className="main">
      <div className="top">
        <div className="crumb">
          <button className="back-btn" onClick={onBack}>
            ← {backLabel}
          </button>
          <span>/</span>
          <b>{label}</b>
        </div>
      </div>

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
        </article>
      </div>
    </main>
  );
}
