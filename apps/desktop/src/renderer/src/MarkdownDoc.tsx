import { useEffect, useMemo, useState, type ReactNode } from "react";

// A line of the plan the user wants to comment on.
export type CommentTarget = {
  // 1-based line number in the Markdown given to MarkdownDoc.
  lineNumber: number;
  // The Markdown of that line, as written.
  line: string;
  // The text of the line, as shown.
  text: string;
};

export function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    else parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// `line` is the 1-based source line of one-line blocks, and `source` its Markdown.
type LineRef = { line: number; source: string };
type Block =
  | ({ kind: "h1"; text: string } & LineRef)
  | ({ kind: "h2"; text: string } & LineRef)
  | ({ kind: "h3"; text: string } & LineRef)
  | ({ kind: "task"; text: string; done: boolean } & LineRef)
  | ({ kind: "bullet"; text: string; indent: boolean } & LineRef)
  | ({ kind: "image"; alt: string; src: string } & LineRef)
  | { kind: "code"; text: string }
  | ({ kind: "p"; text: string } & LineRef);

function parseBlocks(body: string): Block[] {
  const lines = body.split(/\r?\n/);
  const blocks: Block[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (const [index, line] of lines.entries()) {
    const ref: LineRef = { line: index + 1, source: line.trim() };
    if (line.trim().startsWith("```")) {
      if (inCode) {
        blocks.push({ kind: "code", text: codeLines.join("\n") });
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) continue;

    const img = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (img) {
      blocks.push({ kind: "image", alt: img[1], src: img[2], ...ref });
      continue;
    }
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    if (h1) {
      blocks.push({ kind: "h1", text: h1[1], ...ref });
      continue;
    }
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      blocks.push({ kind: "h2", text: h2[1], ...ref });
      continue;
    }
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) {
      blocks.push({ kind: "h3", text: h3[1], ...ref });
      continue;
    }
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (task) {
      blocks.push({ kind: "task", done: task[1] !== " ", text: task[2], ...ref });
      continue;
    }
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    if (bullet) {
      blocks.push({ kind: "bullet", text: bullet[2], indent: bullet[1].length >= 2, ...ref });
      continue;
    }
    blocks.push({ kind: "p", text: trimmed, ...ref });
  }
  if (inCode && codeLines.length > 0) blocks.push({ kind: "code", text: codeLines.join("\n") });
  return blocks;
}

function AssetImage({ contextFile, src, alt }: { contextFile?: string; src: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (/^(https?:\/\/|data:image\/)/i.test(src)) {
      setUrl(src);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    window.mdless.readAsset(src, contextFile).then((asset) => {
      if (!active) return;
      if (!asset) {
        setMissing(true);
        return;
      }
      const bytes = new Uint8Array(asset.data.byteLength);
      bytes.set(asset.data);
      const blob = new Blob([bytes], { type: asset.mimeType });
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [contextFile, src]);

  if (missing) return <div className="plan-img-missing">Missing image: {src}</div>;
  if (!url) return null;
  return (
    <figure className="plan-figure">
      <img src={url} alt={alt} />
    </figure>
  );
}

function renderBlock(block: Block, key: number, contextFile?: string): ReactNode {
  switch (block.kind) {
    case "h1":
      return <h1 key={key}>{renderInline(block.text)}</h1>;
    case "h2":
      return <h2 key={key}>{renderInline(block.text)}</h2>;
    case "h3":
      return <h3 key={key}>{renderInline(block.text)}</h3>;
    case "task":
      return (
        <div key={key} className={`plan-task ${block.done ? "is-done" : ""}`}>
          <span className={`plan-check ${block.done ? "is-done" : ""}`} aria-hidden="true">
            {block.done ? "✓" : ""}
          </span>
          <span>{block.text ? renderInline(block.text) : <em className="plan-empty-task">Empty step</em>}</span>
        </div>
      );
    case "bullet":
      return (
        <div key={key} className={`plan-bullet ${block.indent ? "is-nested" : ""}`}>
          <span>•</span>
          <span>{renderInline(block.text)}</span>
        </div>
      );
    case "image":
      return <AssetImage key={key} contextFile={contextFile} src={block.src} alt={block.alt} />;
    case "code":
      return (
        <pre key={key} className="plan-code">
          <code>{block.text}</code>
        </pre>
      );
    case "p":
      return <p key={key}>{renderInline(block.text)}</p>;
  }
}

// Renders a plan. With `onCommentLine`, hovering a line shows a + button on
// its left that asks to comment on that line.
export function MarkdownDoc({
  markdown,
  contextFile,
  onCommentLine,
}: {
  markdown: string;
  contextFile?: string;
  onCommentLine?: (target: CommentTarget) => void;
}) {
  const blocks = useMemo(() => parseBlocks(markdown), [markdown]);
  return (
    <>
      {blocks.map((block, i) => {
        if (!onCommentLine || block.kind === "code") return renderBlock(block, i, contextFile);
        const text = block.kind === "image" ? block.alt || block.src : block.text;
        return (
          <div key={i} className="plan-line" data-line={block.line}>
            <button
              type="button"
              className="plan-line-add"
              aria-label={`Comment on line ${block.line}`}
              title="Comment on this line"
              onClick={() => onCommentLine({ lineNumber: block.line, line: block.source, text })}
            >
              +
            </button>
            {renderBlock(block, i, contextFile)}
          </div>
        );
      })}
    </>
  );
}
