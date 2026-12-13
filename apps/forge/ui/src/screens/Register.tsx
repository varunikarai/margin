/**
 * Jira admin page: the equipment register the checks run against, and its CSV import.
 * Layout: the register in use, step 1 (paste and check), step 2 (what the import would change),
 * the import history as a revision table, and the sample controls. The words are the UI Kit page's.
 */
import { useEffect, useState } from "react";
import { plainError, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import type {
  RegisterCheck,
  RegisterError,
  RegisterStatus,
  ValueChange,
} from "../types";
import { splitValueHint } from "./registerHints";
import { SampleControls } from "./SampleControls";
import "./register.css";

const tags = (xs: string[]) =>
  xs.length > 12
    ? `${xs.slice(0, 12).join(", ")} and ${xs.length - 12} more`
    : xs.join(", ");
const short = (h?: string) => (h ? h.slice(0, 12) : "unreadable");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Units on a scale that does not start at zero: now ÷ was there is not how far the value moved. */
const OFFSET_UNITS: ReadonlySet<string> = new Set([
  "barg",
  "kPag",
  "psig",
  "degC",
  "degF",
  "°C",
  "°F",
]);

/**
 * How far a value moved. A value the engine flagged as ten times or more says what the engine says
 * (it compares absolute SI, so 10 → 145 barg is "about 13 times larger"); otherwise "×1.08" only when
 * both are numbers in one unit on a scale that starts at zero. Nothing for anything else.
 */
export function moved(
  d: ValueChange,
  suspect: string[] = [],
): { text: string; flagged: boolean } {
  const line = suspect.find((l) => l.startsWith(`${d.tag}.${d.field}: `));
  if (line)
    return { text: line.slice(line.lastIndexOf(", ") + 2), flagged: true };
  const ratio =
    typeof d.was === "number" &&
    typeof d.now === "number" &&
    d.was > 0 &&
    d.now > 0 &&
    !d.wasUnit &&
    !OFFSET_UNITS.has(d.unit)
      ? `×${Number((d.now / d.was).toPrecision(3))}`
      : "";
  return { text: ratio, flagged: false };
}

function InUse({ s }: { s: RegisterStatus }) {
  if (s.error) {
    return (
      <Banner tone="error" title="The checks cannot read the register">
        <p>{plainError(s.error)}</p>
        <p>
          Until it can be read, every check refuses approval. Import a clean
          register below; INSTALL.md (Import your own equipment register) has
          the columns.
        </p>
      </Banner>
    );
  }
  const st = s.state;
  const counts = s.counts;
  return (
    <div
      className={`inuse${st?.status === "importing" ? " inuse-importing" : ""}`}
    >
      <p className="inuse-title">
        {s.source === "bundled"
          ? "Demo plant in use"
          : "Equipment register in use"}
      </p>
      <p className="inuse-counts num">
        {counts
          ? `${plural(counts.items, "item")} · ${plural(counts.values, "value")} · ${Object.entries(
              counts.byKind,
            )
              .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
              .map(([k, n]) => `${k} ${n}`)
              .join(", ")}`
          : plural(s.count ?? 0, "item")}
      </p>
      {s.source === "bundled" ? (
        <>
          <p>
            This install reads the bundled demo plant, so Import is off; Check
            shows what an import would change.
          </p>
          <p className="muted">
            Whoever deploys the app can switch it to a register of your own
            (INSTALL.md, "Import your own equipment register").
          </p>
        </>
      ) : (
        <p>
          {st
            ? st.status === "importing"
              ? st.how === "seed"
                ? `Filling the register from the demo plant started ${utc(st.at)} and has not finished; every check refuses until it does. A fill that was cut off starts again by itself 15 minutes after it began, or import a register now.`
                : `An import started ${utc(st.at)} has not finished; every check refuses until an import completes.`
              : `Last ${st.how === "seed" ? "seeded from the demo plant" : "imported"} ${utc(st.at)}${st.by ? ` by account ${st.by}` : ""}.`
            : "Seeded from the demo plant."}
        </p>
      )}
    </div>
  );
}

function History({ s, onRetry }: { s: RegisterStatus; onRetry: () => void }) {
  if (s.source !== "sql") {
    return (
      <p className="muted">
        No imports: this install reads the bundled demo plant, which never
        changes. On an install that keeps its own register, every import is
        listed here.
      </p>
    );
  }
  if (s.importsError) {
    return (
      <Banner
        tone="warning"
        title="The import history could not be read"
        onRetry={onRetry}
      >
        <p>{plainError(s.importsError)}</p>
        <p>The register in use is unaffected.</p>
      </Banner>
    );
  }
  if (!s.imports?.length) {
    return (
      <p className="muted">
        No imports recorded yet. Every import, and every one that failed, is
        recorded here with who ran it, what changed and the plant data before
        and after.
      </p>
    );
  }
  return (
    <div className="table-wrap">
      <table className="imports">
        <thead>
          <tr>
            <th scope="col" className="label">
              Import
            </th>
            <th scope="col" className="label">
              Change
            </th>
            <th scope="col" className="label">
              Plant data
            </th>
          </tr>
        </thead>
        <tbody>
          {s.imports.map((r) => (
            <tr
              key={r.id}
              className={r.outcome === "imported" ? undefined : "import-failed"}
            >
              <td>
                <p className="import-outcome">
                  <strong>
                    {r.outcome === "imported" ? "Imported" : "Failed"}
                  </strong>
                  {` · ${r.outcome === "imported" ? plural(r.count, "item") : plainError(r.error ?? "No reason was recorded.")}`}
                </p>
                <p className="muted num">{`${utc(r.at)}${r.by ? ` · by account ${r.by}` : ""}`}</p>
              </td>
              <td>
                <p className="num">{`${r.diff.added.length} added · ${r.diff.changed.length} changed · ${r.diff.removed.length} removed`}</p>
                {r.diff.changed.length ? (
                  <p className="muted">{`Changed: ${tags(r.diff.changed)}`}</p>
                ) : null}
              </td>
              <td className="num">{`#${short(r.oldHash)} → #${short(r.newHash)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ValueDiff({
  rows,
  suspect,
}: {
  rows: ValueChange[];
  suspect: string[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="table-wrap">
      <table className="valuediff">
        <caption className="label">{`Values that change on changed items (${rows.length})`}</caption>
        <thead>
          <tr>
            <th scope="col" className="label">
              Item
            </th>
            <th scope="col" className="label">
              Field
            </th>
            <th scope="col" className="label">
              Was
            </th>
            <th scope="col" className="label">
              Now
            </th>
            <th scope="col" className="label">
              Unit
            </th>
            <th scope="col" className="label">
              Moved
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const m = moved(d, suspect);
            return (
              <tr
                key={`${d.tag} ${d.field}`}
                className={m.flagged ? "moved-flag" : undefined}
              >
                <th scope="row" className="num">
                  {d.tag}
                </th>
                <td className="num">{d.field}</td>
                <td className="num">
                  {d.was === null
                    ? "none"
                    : d.wasUnit
                      ? `${d.was} ${d.wasUnit}`
                      : String(d.was)}
                </td>
                <td className="num">
                  {d.now === null ? "none" : String(d.now)}
                </td>
                <td className="num">{d.unit}</td>
                <td className="num">{m.text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="banner-list">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

export function Register() {
  const [status, setStatus] = useState<RegisterStatus | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [csv, setCsv] = useState("");
  const [checked, setChecked] = useState<
    { text: string; result: RegisterCheck } | undefined
  >();
  const [busy, setBusy] = useState<"check" | "import" | "export" | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const [exported, setExported] = useState<string | undefined>();
  const [failure, setFailure] = useState<RegisterError[] | undefined>();
  // Check stays enabled on an empty box (don't disable a submit button); clicking it says what to do.
  const [emptyHint, setEmptyHint] = useState(false);

  const refresh = () => api.registerStatus().then(setStatus);
  // A refused call (not a Jira administrator, or Jira could not say) must not leave the page spinning.
  const firstLoad = () => {
    setLoadError(undefined);
    refresh().catch((err: unknown) => setLoadError(plainError(err)));
  };
  useEffect(firstLoad, []);

  // A call that fails (an error, or Forge's time limit on a large register) must never leave the
  // button spinning or the old status on screen: say so, and read the status again.
  const failed = (what: string, err: unknown) =>
    setFailure([
      { line: 0, message: `${what} did not finish: ${plainError(err)}` },
    ]);

  const check = async () => {
    if (!csv.trim()) {
      setEmptyHint(true);
      return;
    }
    setEmptyHint(false);
    setBusy("check");
    setDone(undefined);
    setFailure(undefined);
    try {
      setChecked({ text: csv, result: await api.registerCheck(csv) });
    } catch (err) {
      failed("The check", err);
    } finally {
      setBusy(undefined);
    }
  };
  const doImport = async () => {
    setBusy("import");
    setDone(undefined);
    setFailure(undefined);
    try {
      const r = await api.registerImport(csv);
      if (r.errors.length)
        setFailure(
          r.historyError
            ? [...r.errors, { line: 0, message: r.historyError }]
            : r.errors,
        );
      else {
        setDone(
          `Imported ${r.state?.count ?? 0} items. Every check from now on runs against this register.` +
            (r.historyError
              ? ` Warning: ${r.historyError}, so this import is not in the list below.`
              : ""),
        );
        setChecked(undefined);
      }
    } catch (err) {
      failed("The import", err);
    } finally {
      setBusy(undefined);
      await refresh().catch(() => undefined);
    }
  };
  const doExport = async () => {
    setBusy("export");
    try {
      const r = await api.registerExport();
      setExported(r.csv ?? `Could not read the register: ${r.error}`);
    } catch (err) {
      setExported(`Could not read the register: ${plainError(err)}`);
    } finally {
      setBusy(undefined);
    }
  };

  const result = checked && checked.text === csv ? checked.result : undefined;
  const ready = result && result.errors.length === 0;

  return (
    <main className="screen register">
      {/* No page heading: Jira already prints the page title ("Margin equipment register") above the app. */}
      <p>
        The design data every check runs against. Keep it current by exporting
        your equipment register (or editing the one below) as CSV with the
        columns tag, kind, name, field, value, unit, source, ref: one row per
        value. Whoever owns the plant's design data (usually process safety or
        document control) imports it here after each change to the register.
      </p>

      <section className="reg-section">
        <h2 className="label section-title">Register in use</h2>
        {status ? (
          <InUse s={status} />
        ) : loadError ? (
          <Banner
            tone="error"
            title="The register could not be shown"
            onRetry={firstLoad}
          >
            <p>{loadError}</p>
            <p>
              This page is for Jira administrators. If you are one, try again;
              the register itself is unchanged.
            </p>
          </Banner>
        ) : (
          <p className="muted">Reading the register in use…</p>
        )}
      </section>

      <section className="reg-section">
        <h2 className="label section-title">
          Step 1 · Paste a register and check it
        </h2>
        <label className="label" htmlFor="register-csv">
          Register as CSV, one row per value, comma-separated
        </label>
        <textarea
          id="register-csv"
          name="csv"
          className="num"
          rows={8}
          spellCheck={false}
          placeholder="tag,kind,name,field,value,unit,source,ref"
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            if (e.target.value.trim()) setEmptyHint(false);
          }}
        />
        <div className="reg-actions">
          <Button
            kind="primary"
            busy={busy === "check"}
            disabled={busy !== undefined}
            onClick={check}
          >
            Check
          </Button>
          <Button
            kind="secondary"
            busy={busy === "import"}
            disabled={busy !== undefined || !ready || !result?.canImport}
            onClick={doImport}
          >
            Import
          </Button>
          <Button
            kind="secondary"
            busy={busy === "export"}
            disabled={busy !== undefined}
            onClick={doExport}
          >
            Show the register in use as CSV
          </Button>
        </div>
        {emptyHint ? (
          <Banner tone="info">
            <p>
              Paste a register first: CSV with the columns tag, kind, name,
              field, value, unit, source, ref, one row per value. To start from
              the one in use, click Show the register in use as CSV and copy it
              into the box.
            </p>
          </Banner>
        ) : null}
        {exported ? (
          <>
            <pre className="exported num">{exported}</pre>
            <Button kind="text" onClick={() => setExported(undefined)}>
              Hide the CSV
            </Button>
          </>
        ) : null}
        {done ? (
          <Banner tone="success" title="Imported">
            <p>{done}</p>
          </Banner>
        ) : null}
        {failure ? (
          <Banner tone="error" title="Not imported">
            <Lines
              lines={failure.map((e) =>
                e.line ? `Line ${e.line}: ${e.message}` : e.message,
              )}
            />
          </Banner>
        ) : null}
      </section>

      {result ? (
        <section className="reg-section">
          <h2 className="label section-title">
            Step 2 · What the import would change
          </h2>
          {result.errors.length > 0 ? (
            <Banner
              tone="error"
              title={`${plural(result.errors.length, "problem")}: nothing will be imported`}
            >
              <Lines
                lines={result.errors.map((e) => `Line ${e.line}: ${e.message}`)}
              />
              {splitValueHint(result.errors) ? (
                <p>{splitValueHint(result.errors)}</p>
              ) : null}
            </Banner>
          ) : null}
          {ready && result.suspect?.length ? (
            <Banner
              tone="warning"
              title={`${plural(result.suspect.length, "value")} moved ten times or more: check the unit before importing`}
            >
              <Lines lines={result.suspect} />
              <p>
                A specific gravity entered as kg/m3, or psi entered as barg,
                would let a change through that should be refused.
              </p>
            </Banner>
          ) : null}
          {ready && result.outOfRange?.length ? (
            <Banner
              tone="warning"
              title={`${plural(result.outOfRange.length, "value")} outside the usual range for a liquid: check the unit before importing`}
            >
              <Lines lines={result.outOfRange} />
              <p>
                Nothing is on record to compare these with, and only a liquid
                near its critical point reaches such values. A compressibility
                copied per psi, or a bulk modulus in GPa written as MPa, would
                make a line closed in look safe.
              </p>
            </Banner>
          ) : null}
          {ready && result.dropped?.length ? (
            <Banner
              tone="warning"
              title={`${plural(result.dropped.length, "value")} on record not in this import: check nothing was left out`}
            >
              <Lines lines={result.dropped} />
              <p>
                A check takes a missing alarm, trip or operating limit as
                absent, and compares no relief valve the register does not name.
              </p>
            </Banner>
          ) : null}
          {ready && result.diff ? (
            <div className="reads">
              <p className="reads-title">{`Reads cleanly: ${plural(result.count ?? 0, "item")}`}</p>
              <p className="num">{`${result.diff.added.length} added · ${result.diff.changed.length} changed · ${result.diff.removed.length} removed · ${result.diff.unchanged} unchanged`}</p>
              {result.diff.added.length > 0 ? (
                <p>{`Added: ${tags(result.diff.added)}`}</p>
              ) : null}
              {result.diff.changed.length > 0 ? (
                <p>{`Changed: ${tags(result.diff.changed)}`}</p>
              ) : null}
              {result.diff.removed.length > 0 ? (
                <p>{`Removed: ${tags(result.diff.removed)}`}</p>
              ) : null}
              {result.currentError ? (
                <p>{`The register in use could not be read (${result.currentError}), so every item counts as added.`}</p>
              ) : null}
              <ValueDiff
                rows={(result.valueDiff ?? []).filter((d) =>
                  result.diff!.changed.includes(d.tag),
                )}
                suspect={result.suspect ?? []}
              />
              {!result.canImport ? (
                <p>
                  <strong>Import is off:</strong> this install reads the bundled
                  demo plant. The counts above are what an import would change.
                </p>
              ) : (
                <p className="muted">
                  Items approved before an import show "Plant data changed since
                  approval" in their panel, and "Approved on older plant data"
                  in the plant explorer.
                </p>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="reg-section">
        <h2 className="label section-title">Import history</h2>
        {status ? (
          <History
            s={status}
            onRetry={() =>
              refresh().catch((err: unknown) => setLoadError(plainError(err)))
            }
          />
        ) : loadError ? (
          <p className="muted">Shown once the register in use can be read.</p>
        ) : (
          <p className="muted">Reading the import history…</p>
        )}
      </section>

      <SampleControls />
    </main>
  );
}
