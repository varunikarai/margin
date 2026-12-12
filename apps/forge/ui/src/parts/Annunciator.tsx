import type { Status } from "../types";
import "./parts.css";

type Cell = "within" | "review" | "blocked";

const CELLS: { cell: Cell; word: string; name: string }[] = [
  { cell: "within", word: "Within", name: "Within limits" },
  { cell: "review", word: "Review", name: "Review needed" },
  { cell: "blocked", word: "Blocked", name: "Blocked" },
];

/** Which cell lights. PASS lights nothing: normal is quiet. */
const LIT: Record<Status, Cell | null> = { PASS: null, NEEDS_MOC: "review", NEEDS_DATA: "review", BLOCK: "blocked" };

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
