import { useEffect, useMemo, useState, type ReactNode } from "react";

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

type Block =
  | { kind: "h1"; text: string }
  | { kind: "h2"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "task"; text: string; done: boolean }
  | { kind: "bullet"; text: string; indent: boolean }
  | { kind: "image"; alt: string; src: string }
  | { kind: "code"; text: string }
  | { kind: "p"; text: string };

function parseBlocks(body: string): Block[] {
  const lines = body.split(/\r?\n/);
  const blocks: Block[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (const line of lines) {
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
      blocks.push({ kind: "image", alt: img[1], src: img[2] });
      continue;
    }
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    if (h1) {
      blocks.push({ kind: "h1", text: h1[1] });
      continue;
    }
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      blocks.push({ kind: "h2", text: h2[1] });
      continue;
    }
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) {
      blocks.push({ kind: "h3", text: h3[1] });
      continue;
    }
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (task) {
      blocks.push({ kind: "task", done: task[1] !== " ", text: task[2] });
      continue;
    }
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    if (bullet) {
      blocks.push({ kind: "bullet", text: bullet[2], indent: bullet[1].length >= 2 });
      continue;
    }
    blocks.push({ kind: "p", text: trimmed });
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

export function MarkdownDoc({ markdown, contextFile }: { markdown: string; contextFile?: string }) {
  const blocks = useMemo(() => parseBlocks(markdown), [markdown]);
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.kind) {
          case "h1":
            return <h1 key={i}>{renderInline(block.text)}</h1>;
          case "h2":
            return <h2 key={i}>{renderInline(block.text)}</h2>;
          case "h3":
            return <h3 key={i}>{renderInline(block.text)}</h3>;
          case "task":
            return (
              <div key={i} className={`plan-task ${block.done ? "is-done" : ""}`}>
                <span className={`plan-check ${block.done ? "is-done" : ""}`} aria-hidden="true">
                  {block.done ? "✓" : ""}
                </span>
                <span>{block.text ? renderInline(block.text) : <em className="plan-empty-task">Empty step</em>}</span>
              </div>
            );
          case "bullet":
            return (
              <div key={i} className={`plan-bullet ${block.indent ? "is-nested" : ""}`}>
                <span>•</span>
                <span>{renderInline(block.text)}</span>
              </div>
            );
          case "image":
            return <AssetImage key={i} contextFile={contextFile} src={block.src} alt={block.alt} />;
          case "code":
            return (
              <pre key={i} className="plan-code">
                <code>{block.text}</code>
              </pre>
            );
          case "p":
            return <p key={i}>{renderInline(block.text)}</p>;
        }
      })}
    </>
  );
}
