/** "Show the maths": every check's arithmetic, and the formula, inputs with sources, results and citations behind it. */
import { useState } from "react";
import { CHECK_NAMES } from "../../../src/frontend/gauge";
import { SOURCE_LOOK, helpFor, utc } from "../../../src/frontend/look";
import { Button } from "../parts/Button";
import { StatusMark } from "../parts/StatusMark";
import type { Assessment, Maths, MathsValue } from "../types";

/** "Replacement in kind (C1)": the name first, the code in brackets for the auditor. */
export const checkTitle = (id: string) => (CHECK_NAMES[id] && id !== "INPUT" && id !== "UNITS" ? `${CHECK_NAMES[id]} (${id})` : (CHECK_NAMES[id] ?? id));

/** One input or result as the maths lists it: name, value as recorded, source, reference. */
export function InputRow({ v }: { v: MathsValue }) {
  return (
    <li className="input-row">
      <code className="num">{v.name}</code>
      <span className="num">{`${v.value} ${v.unit}`.trim()}</span>
      {v.source ? <span className={`source source-${v.source}`}>{SOURCE_LOOK[v.source].text}</span> : null}
      {v.ref ? <span className="input-ref">{v.ref}</span> : null}
    </li>
  );
}

function MathsDetail({ m, version }: { m: Maths; version: string }) {
  return (
    <div className="maths-detail">
      {m.formula ? (
        <p>
          <span className="label">Formula </span>
          <code className="num">{m.formula}</code>
        </p>
      ) : null}
      {m.inputs.length ? (
        <>
          <p className="label">Inputs</p>
          <ul className="input-list">
            {m.inputs.map((v) => (
              <InputRow key={v.name} v={v} />
            ))}
          </ul>
        </>
      ) : null}
      {m.results.length ? (
        <>
          <p className="label">Results</p>
          <ul className="input-list">
            {m.results.map((v) => (
              <InputRow key={v.name} v={v} />
            ))}
          </ul>
        </>
      ) : null}
      {m.citations.length ? (
        <>
          <p className="label">Rests on</p>
          <ul className="citations">
            {m.citations.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </>
      ) : null}
      {version ? <p className="muted">{`Formula version ${version}. Inputs are as recorded; results to six significant figures.`}</p> : null}
    </div>
  );
}

function CheckMaths({ c }: { c: Assessment["checks"][number] }) {
  const [open, setOpen] = useState(false);
  const m = c.maths;
  const hasDetail = !!m && (m.formula !== "" || m.inputs.length > 0 || m.citations.length > 0);
  return (
    <section className="check-maths">
      <header className="check-maths-head">
        <span className="check-maths-title">{checkTitle(c.checkId)}</span>
        <StatusMark status={c.status} />
        {c.estimate ? <span className="label">estimate</span> : null}
      </header>
      <ol className="workings">
        {c.arithmetic.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
      {c.notes.map((n, i) => (
        <p key={i} className="muted">
          {n}
        </p>
      ))}
      {hasDetail ? (
        <Button kind="text" onClick={() => setOpen(!open)}>
          {open ? "Hide inputs and sources" : `Inputs and sources${m!.inputs.length ? ` (${m!.inputs.length})` : ""}`}
        </Button>
      ) : null}
      {open && m ? <MathsDetail m={m} version={c.formulaVersion} /> : null}
    </section>
  );
}

/** Every check of the verdict, with the engine version and time. */
export function Arithmetic({ a }: { a: Assessment }) {
  return (
    <div className="arithmetic">
      {a.checks.map((c) => (
        <CheckMaths key={c.checkId} c={c} />
      ))}
      <p className="muted num">{`Engine ${a.engineVersion} · computed ${utc(a.computedAt)}`}</p>
    </div>
  );
}

/** "What do these numbers mean?": one line per term the bars use; folded in the narrow view. */
export function NumberHelp({ limits, initiallyOpen }: { limits: { checkId: string; name: string; unit: string }[]; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const lines = helpFor(limits);
  if (lines.length === 0) return null;
  return (
    <div className="number-help">
      <Button kind="text" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide the help on these numbers" : "What do these numbers mean?"}
      </Button>
      {open ? (
        <dl>
          {lines.map((l) => (
            <div key={l.term}>
              <dt>{l.term}</dt>
              <dd>{l.text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
