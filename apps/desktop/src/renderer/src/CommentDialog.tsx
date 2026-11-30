import { useEffect, useRef, useState } from "react";
import type { CommentTarget } from "./MarkdownDoc";
import { renderInline } from "./MarkdownDoc";

type Props = {
  file: string;
  target: CommentTarget;
  onClose: () => void;
};

// Asks for a comment on one line of the plan, then sends it to the agent,
// which revises the plan in the session that wrote it.
export function CommentDialog({ file, target, onClose }: Props) {
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const mod = window.mdless.platform === "darwin" ? "⌘" : "Ctrl+";

  useEffect(() => {
    field.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sending, onClose]);

  const send = async () => {
    if (!comment.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      await window.mdless.commentOnTask(file, {
        lineNumber: target.lineNumber,
        line: target.line,
        comment: comment.trim(),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
          : String(err),
      );
      setSending(false);
    }
  };

  return (
    <div className="overlay" onClick={() => !sending && onClose()}>
      <div
        className="dialog comment-dialog"
        role="dialog"
        aria-label="Comment on the plan"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">Line {target.lineNumber}</div>
        <blockquote className="comment-quote">{renderInline(target.text)}</blockquote>
        <textarea
          ref={field}
          className="dialog-prompt"
          rows={3}
          placeholder="What should change? The agent revises the plan right away."
          value={comment}
          disabled={sending}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void send();
            }
          }}
        />
        {error && <p className="confirm-copy confirm-warn">{error}</p>}
        <div className="dialog-foot">
          <button className="btn" disabled={sending} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-dark" disabled={sending || !comment.trim()} onClick={() => void send()}>
            {sending ? "Sending…" : "Send"} <kbd className="btn-kbd">{mod}↵</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
