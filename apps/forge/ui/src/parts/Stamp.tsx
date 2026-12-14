/** The verdict stamped on the sheet: the word, and the governing check's name. PASS gets no stamp. */
import { CHECK_NAMES } from "../../../src/frontend/gauge";
import type { Status } from "../types";
import "./verdict.css";

const WORD: Record<Status, string | null> = { BLOCK: "REFUSED", NEEDS_MOC: "MOC REVIEW", NEEDS_DATA: "DATA NEEDED", PASS: null };

export function Stamp({ status, checkId, animate = false }: { status: Status; checkId: string; animate?: boolean }) {
  const word = WORD[status];
  if (!word) return null;
  const name = (CHECK_NAMES[checkId] ?? checkId).toUpperCase();
  return (
    <div className={`stamp stamp-${status}${animate ? " stamp-in" : ""}`}>
      <span className="stamp-word">{word}</span>
      <span className="stamp-check">{name}</span>
    </div>
  );
}
