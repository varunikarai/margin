import type { Status } from "../types";
import "./parts.css";

type Cell = "within" | "review" | "blocked";

const CELLS: { cell: Cell; word: string; name: string }[] = [
  { cell: "within", word: "Within", name: "Within limits" },
  { cell: "review", word: "Review", name: "Review needed" },
  { cell: "blocked", word: "Blocked", name: "Blocked" },
];

/**
 * Which cell lights, by what Jira does with the approval. PASS lights nothing: normal is quiet.
 * NEEDS_MOC goes on to review; BLOCK and NEEDS_DATA are both refused, so both light Blocked
 * (red for BLOCK, teal for NEEDS_DATA, and the status mark beside it names which).
 */
const LIT: Record<Status, Cell | null> = { PASS: null, NEEDS_MOC: "review", NEEDS_DATA: "blocked", BLOCK: "blocked" };

/** A three-cell annunciator: only the active cell lights. `null` (no verdict) leaves every cell dark. */
export function Annunciator({ status }: { status: Status | null }) {
  const lit = status ? LIT[status] : null;
  return (
    <div className="annunciator" role="group" aria-label="Verdict">
      {CELLS.map(({ cell, word, name }) => (
        <div
          key={cell}
          className={`ann-cell ann-${cell}${lit === cell ? " ann-lit" : ""}${lit === cell && status ? ` ann-${status}` : ""}`}
          aria-current={lit === cell ? "true" : undefined}
          aria-label={cell === "blocked" ? undefined : name}
        >
          {word}
        </div>
      ))}
    </div>
  );
}
