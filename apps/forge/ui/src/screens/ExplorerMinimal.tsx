/**
 * The plant explorer as a plain list: every work item in the MOC project, its equipment, the
 * verdict computed now and its Jira status. This moves the explorer module onto Custom UI;
 * T-a2ca replaces it with the full explorer screen (screens/Explorer.tsx).
 */
import { router } from "@forge/bridge";
import { useEffect, useState } from "react";
import { plainError, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Button } from "../parts/Button";
import { Sheet } from "../parts/Sheet";
import { StatusMark } from "../parts/StatusMark";
import type { ExplorerPage } from "../types";
import "./explorer-min.css";

export function ExplorerMinimal() {
  const [page, setPage] = useState<ExplorerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .getExplorer()
      .then((r) => ("error" in r ? setError(plainError(r.error)) : setPage(r)))
      .catch((e: unknown) => setError(plainError(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  if (!page) {
    return (
      <main className="screen explorer-min">
        {loading ? (
          <p className="screen-message">Checking every change in the MOC project…</p>
        ) : (
          <div className="failure" role="alert">
            <p className="failure-title">The plant explorer could not load</p>
            <p>{error ?? "No reason was given."}</p>
            <Button kind="secondary" onClick={load}>
              Retry
            </Button>
          </div>
        )}
      </main>
    );
  }

  return (
    <main className="screen explorer-min">
      <p className="explorer-min-intro">
        {`Every work item in ${page.project}. Verdicts are computed now against the plant data on record, ${utc(page.computedAt)}; opening this page records nothing.`}
      </p>
      {error ? (
        <div className="failure" role="alert">
          <p className="failure-title">Refresh failed</p>
          <p>{error}</p>
        </div>
      ) : null}
      {page.warnings.map((w) => (
        <p key={w} className="explorer-min-warning">
          {w}
        </p>
      ))}
      <Sheet title={`Work items · ${page.project}`} mark={`${page.rows.length}`}>
        {page.rows.length === 0 ? (
          <p className="screen-message">{`No work items in ${page.project} yet.`}</p>
        ) : (
          <table className="explorer-min-table">
            <thead>
              <tr>
                <th className="label">Work item</th>
                <th className="label">Equipment</th>
                <th className="label">Verdict now</th>
                <th className="label">Jira status</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <a
                      className="num"
                      href={r.url}
                      onClick={(e) => {
                        e.preventDefault();
                        void router.open(r.url);
                      }}
                    >
                      {r.key}
                    </a>
                    <div className="explorer-min-summary">{r.summary}</div>
                  </td>
                  <td className="num">{r.tag ?? "-"}</td>
                  <td>{r.verdict ? <StatusMark status={r.verdict.status} /> : <span className="explorer-min-none">No change recorded</span>}</td>
                  <td>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>
      <div className="explorer-min-actions">
        <Button kind="secondary" busy={loading} onClick={load}>
          Refresh
        </Button>
      </div>
    </main>
  );
}
