import type { Status } from "./format";

// The status icons of the tasks list, in the style of Linear: a circle that
// fills up as the task moves through the flow.
export function StatusIcon({ status }: { status: Status }) {
  switch (status) {
    case "backlog":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="5.5" fill="none" style={{ stroke: "var(--subtle)" }} strokeWidth="1.5" strokeDasharray="2 2" />
        </svg>
      );
    case "plan":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="#7c3aed" strokeWidth="1.5" />
          <path d="M7 7V3.5A3.5 3.5 0 0 1 10.5 7z" fill="#7c3aed" />
        </svg>
      );
    case "build":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="#f5a623" strokeWidth="1.5" />
          <path d="M7 7V3.5A3.5 3.5 0 0 1 7 10.5z" fill="#f5a623" />
        </svg>
      );
    case "review":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="#16a34a" strokeWidth="1.5" />
          <path d="M7 7V3.5A3.5 3.5 0 1 1 3.5 7z" fill="#16a34a" />
        </svg>
      );
    case "shipping":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="#0070f3" strokeWidth="1.5" />
          <circle cx="7" cy="7" r="3.5" fill="#0070f3" />
        </svg>
      );
    case "done":
      return (
        <svg className="ring" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="6" style={{ fill: "var(--fg)" }} />
          <path d="M4.5 7.2l1.7 1.7 3.3-3.4" fill="none" style={{ stroke: "var(--on-fg)" }} strokeWidth="1.5" />
        </svg>
      );
  }
}

export function ProgressRing({ done, total }: { done: number; total: number }) {
  const circumference = 2 * Math.PI * 4.5;
  const filled = total === 0 ? 0 : (done / total) * circumference;
  return (
    <svg viewBox="0 0 12 12" width="12" height="12">
      <circle cx="6" cy="6" r="4.5" fill="none" style={{ stroke: "var(--track)" }} strokeWidth="1.6" />
      <circle
        cx="6"
        cy="6"
        r="4.5"
        fill="none"
        style={{ stroke: "var(--fg)" }}
        strokeWidth="1.6"
        strokeDasharray={`${filled} ${circumference}`}
        transform="rotate(-90 6 6)"
      />
    </svg>
  );
}

export function TasksIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
      <path d="M5 6h6M5 8.5h6M5 11h3.5" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

export function TerminalIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
      <path d="M5 6.3 7.2 8 5 9.7M8.5 9.8h2.5" />
    </svg>
  );
}

export function SpinnerIcon({ color = "#7c3aed" }: { color?: string }) {
  return (
    <svg className="ring spinner" viewBox="0 0 14 14" aria-label="Running">
      <circle cx="7" cy="7" r="5.5" fill="none" style={{ stroke: "var(--track)" }} strokeWidth="1.7" />
      <path d="M7 1.5A5.5 5.5 0 0 1 12.5 7" fill="none" style={{ stroke: color }} strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

// Theme toggle icons: light, dark.
export function SunIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1" />
    </svg>
  );
}

export function MoonIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8z" />
    </svg>
  );
}

export function SyncIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      className={spinning ? "icon-sm spinner" : "icon-sm"}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9M2.5 8a5.5 5.5 0 0 1 9.4-3.9" />
      <path d="M12.2 1.8v2.6H9.6M3.8 14.2v-2.6h2.6" />
    </svg>
  );
}

// The caret of a section that opens and closes, in the style of Linear: a
// small solid triangle that points right when closed and down when open.
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`chev${open ? " open" : ""}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 4.5v7a.5.5 0 0 0 .82.38l4.2-3.5a.5.5 0 0 0 0-.76l-4.2-3.5A.5.5 0 0 0 6 4.5Z" fill="currentColor" />
    </svg>
  );
}
