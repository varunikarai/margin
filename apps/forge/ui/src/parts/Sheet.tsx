import type { ReactNode } from "react";
import "./parts.css";

/** A drawing sheet: a frame, a title strip (label left, revision mark right), and an optional 12 px grid. */
export function Sheet({ title, mark, grid = false, children }: { title: string; mark?: string; grid?: boolean; children: ReactNode }) {
  return (
    <section className="sheet" aria-label={title}>
      <header className="sheet-title">
        <span className="label">{title}</span>
        {mark ? <span className="sheet-mark num">{mark}</span> : null}
      </header>
      <div className={grid ? "sheet-body sheet-grid" : "sheet-body"}>{children}</div>
    </section>
  );
}
