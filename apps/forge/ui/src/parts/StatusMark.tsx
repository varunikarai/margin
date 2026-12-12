import type { Status } from "../types";
import "./parts.css";

/** Every status is a word, a shape and a colour together, never colour alone. */
export const STATUS_WORD: Record<Status, string> = {
  BLOCK: "Blocked",
  NEEDS_DATA: "Data needed",
  NEEDS_MOC: "MOC review",
  PASS: "Within limits",
};

const SHAPE: Record<Status, "square" | "diamond" | "triangle" | "check"> = {
  BLOCK: "square",
  NEEDS_DATA: "diamond",
  NEEDS_MOC: "triangle",
  PASS: "check",
};

function Shape({ status }: { status: Status }) {
  const shape = SHAPE[status];
  return (
    <svg className={`mark mark-${shape}`} data-shape={shape} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      {shape === "square" ? <rect x="1" y="1" width="10" height="10" /> : null}
      {shape === "diamond" ? <path d="M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z" /> : null}
      {shape === "triangle" ? <path d="M6 0.8 L11.4 11 L0.6 11 Z" /> : null}
      {shape === "check" ? <path d="M1.5 6.5 L4.6 9.5 L10.5 2.5" /> : null}
    </svg>
  );
}

/** The status shape and, unless `label` is false, its word. Without the word the shape carries it as a label. */
export function StatusMark({ status, label = true }: { status: Status; label?: boolean }) {
  return (
    <span className={`status status-${status}`} data-status={status} aria-label={label ? undefined : STATUS_WORD[status]} role={label ? undefined : "img"}>
      <Shape status={status} />
      {label ? <span className="status-word">{STATUS_WORD[status]}</span> : null}
    </span>
  );
}
