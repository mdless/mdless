import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentLogEntry } from "../../shared/api";
import { Chevron, SpinnerIcon } from "./icons";
import { MarkdownDoc } from "./MarkdownDoc";

type ToolItem = {
  kind: "tool";
  at: number;
  id?: string;
  // The tool name. Old logs only have the friendly phrase, in `text`.
  tool?: string;
  input?: string;
  text: string;
  result?: { text: string; isError: boolean };
};
type Item = ToolItem | { kind: "status" | "text" | "error" | "comment"; at: number; text: string };

// Pairs each tool call with its result. Logs written before results were
// saved only have `kind` and `text`, and show as before.
export function threadItems(log: AgentLogEntry[]): Item[] {
  const items: Item[] = [];
  const byId = new Map<string, ToolItem>();
  for (const entry of log) {
    if (entry.kind === "tool") {
      const item: ToolItem = { kind: "tool", at: entry.at, id: entry.id, tool: entry.tool, input: entry.input, text: entry.text };
      if (entry.id) byId.set(entry.id, item);
      items.push(item);
    } else if (entry.kind === "tool_result") {
      const result = { text: entry.text, isError: Boolean(entry.isError) };
      const call = entry.id ? byId.get(entry.id) : undefined;
      if (call && !call.result) call.result = result;
      else items.push({ kind: "tool", at: entry.at, text: "Tool result", result });
    } else {
      items.push({ kind: entry.kind, at: entry.at, text: entry.text });
    }
  }
  return items;
}

function time(at: number): string {
  return new Date(at).toTimeString().slice(0, 8);
}

function ToolRow({ item, live }: { item: ToolItem; live: boolean }) {
  const failed = Boolean(item.result?.isError);
  // Failures start open, so the error shows without a click.
  const [open, setOpen] = useState(failed);
  const hasOutput = Boolean(item.result?.text);
  const label = item.tool ?? item.text;
  return (
    <div className={`activity-row kind-tool ${failed ? "is-failed" : ""}`} title={time(item.at)}>
      <button
        type="button"
        className="thread-tool"
        disabled={!hasOutput}
        aria-expanded={hasOutput ? open : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="thread-tool-chev">{hasOutput && <Chevron open={open} />}</span>
        <span className={item.tool ? "thread-tool-name" : "thread-tool-phrase"}>{label}</span>
        {item.input && <span className="thread-tool-input">{item.input}</span>}
        {failed && <span className="thread-tool-failed">failed</span>}
        {live && item.tool && !item.result && <SpinnerIcon color="var(--muted)" />}
      </button>
      {open && hasOutput && <pre className="thread-tool-output">{item.result!.text}</pre>}
    </div>
  );
}

// The agent's thread, as a conversation: its messages in Markdown, each tool
// call on one line with its output a click away, errors in red. While the
// agent runs, it follows the end, unless you scrolled up to read.
export function AgentThread({ log, live }: { log: AgentLogEntry[]; live: boolean }) {
  const items = useMemo(() => threadItems(log), [log]);
  const listRef = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && (atEnd.current || !live)) list.scrollTop = list.scrollHeight;
    // Only on open and when new items come in.
  }, [items.length]);

  // The last tool call shows a spinner until its result comes in.
  let lastTool = -1;
  items.forEach((item, idx) => {
    if (item.kind === "tool") lastTool = idx;
  });

  return (
    <div
      className="activity-list"
      ref={listRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      {items.map((item, idx) => {
        const key = `${item.at}-${idx}`;
        switch (item.kind) {
          case "tool":
            return <ToolRow key={key} item={item} live={live && idx === lastTool} />;
          case "text":
            return (
              <div key={key} className="activity-row kind-text" title={time(item.at)}>
                <MarkdownDoc markdown={item.text} />
              </div>
            );
          case "comment":
            return (
              <div key={key} className="activity-row kind-comment" title={time(item.at)}>
                {item.text}
              </div>
            );
          case "error":
            return (
              <div key={key} className="activity-row kind-error">
                <span className="activity-time">{time(item.at)}</span>
                <span className="activity-text">{item.text}</span>
              </div>
            );
          case "status":
            return (
              <div key={key} className="activity-row kind-status">
                <span className="activity-time">{time(item.at)}</span>
                <span className="activity-text">{item.text}</span>
              </div>
            );
        }
      })}
    </div>
  );
}
