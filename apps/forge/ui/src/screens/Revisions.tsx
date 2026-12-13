/**
 * The verdict history as a drawing's revision table: newest first, runs of the same result on
 * the same data grouped, each entry with Replay inline. The words are the UI Kit panel's.
 */
import { requestJira } from "@forge/bridge";
import { useEffect, useState } from "react";
import { type HistoryGroup, groupBy, groupRuns, groupSpan, groupSurfaces, splitReason } from "../../../src/frontend/historyGroups";
import { plainError, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import { StatusMark } from "../parts/StatusMark";
import type { HistoryRow, LimitLine, ReplayResult } from "../types";
import { checkTitle } from "./Maths";

const SURFACES: Record<string, string> = {
  validator: "Workflow transition",
  "close-validator": "Close check",
  "panel-save": "Saved in the panel",
  "panel-recheck": "Re-check",
  "panel-view": "Checked when the panel first saw this change",
  check_change: "Rovo / MCP check",
  explain_verdict: "Rovo / MCP explain",
  "verdict-comment": "Rovo verdict comment",
  "moc-package": "MOC package",
};

const runName = (h: { surface: string; allowed: boolean }) =>
  h.surface === "validator" ? `Workflow transition ${h.allowed ? "allowed" : "refused"}` : (SURFACES[h.surface] ?? h.surface);

const limitText = (l: LimitLine) =>
  `${l.checkId}: ${l.value.toFixed(2)} ${l.unit} vs ${l.name} ${l.limit.toFixed(2)} ${l.unit}${l.carriedBy ? ` (over, ${l.carriedBy} sized to relieve it)` : l.exceeded ? " (exceeded)" : ""}`;

const names = new Map<string, Promise<string | undefined>>();

/** A Jira user's display name, read once per account as the viewing user. */
function useUserName(accountId?: string): string | undefined {
  const [name, setName] = useState<string | undefined>();
  useEffect(() => {
    if (!accountId) return;
    let live = true;
    if (!names.has(accountId)) {
      names.set(
        accountId,
        requestJira(`/rest/api/3/user?accountId=${encodeURIComponent(accountId)}`)
          .then((r) => (r.ok ? r.json() : undefined))
          .then((j: { displayName?: string } | undefined) => j?.displayName)
          .catch(() => undefined),
      );
    }
    names.get(accountId)!.then((n) => live && setName(n));
    return () => {
      live = false;
    };
  }, [accountId]);
  return name;
}

function By({ accountId }: { accountId?: string }) {
  const name = useUserName(accountId);
  return <>{accountId ? `by ${name ?? "a Jira user"}` : "by the app (no user given)"}</>;
}

function ReplayAnswer({ r }: { r: ReplayResult }) {
  if (r.error) {
    return (
      <Banner tone="warning" title="Replay could not run">
        <p>{plainError(r.error)}</p>
        <p>The record itself is unchanged. Try Replay again.</p>
      </Banner>
    );
  }
  const today = r.today;
  return (
    <Banner tone={r.reproduced ? "success" : "error"} title={r.reproduced ? `Replay reproduces it: ${r.recorded}, every check and step` : "Replay does NOT reproduce it"}>
      {(r.differences ?? []).map((d, i) => (
        <p key={i}>{d}</p>
      ))}
      <p>Re-run with today's engine on the stored change and plant data, at the recorded time.</p>
      {today ? (
        <p>
          {`Today (current plant data and date): ${today.status}, ${today.allowed ? "may be approved" : "refused"}${
            r.todayMatches ? ", same as recorded." : `, differs from the recorded ${r.recorded}${r.plantChangedSince ? " (plant data has changed)" : ""}.`
          }`}
        </p>
      ) : null}
    </Banner>
  );
}

function Entry({ h, rev, inRun = false, split }: { h: HistoryRow; rev?: number; inRun?: boolean; split?: string }) {
  const [replaying, setReplaying] = useState(false);
  const [record, setRecord] = useState(false);
  const [result, setResult] = useState<ReplayResult | undefined>();
  const replay = async () => {
    setReplaying(true);
    try {
      setResult(await api.replay(h.id));
    } catch (e) {
      setResult({ error: plainError(e) });
    } finally {
      setReplaying(false);
    }
  };
  const what = h.surface === "validator" ? runName(h) : `${runName(h)} · ${h.allowed ? "would be allowed" : "would be refused"}`;
  return (
    <li className={`rev${h.allowed ? "" : " rev-refused"}`}>
      <div className="rev-head">
        {rev !== undefined ? <span className="rev-no num">{rev}</span> : null}
        <StatusMark status={h.status} />
        <span className="rev-what">{what}</span>
      </div>
      <p className="rev-meta">
        <span className="num">{utc(h.at)}</span> · <By accountId={h.accountId} />
      </p>
      <p className="rev-change">{`Change: ${h.change}`}</p>
      {h.limits.map((l) => (
        <p key={`${l.checkId}-${l.name}`} className="rev-limit num">
          {limitText(l)}
        </p>
      ))}
      {split ? <p className="muted">{split}</p> : null}
      {inRun || record ? <p className="rev-hash num">{`Input #${h.changeHash} · plant data #${h.plantHash} · engine ${h.engineVersion || "-"} · formulas ${h.formulas}`}</p> : null}
      <div className="rev-actions">
        <Button kind="secondary" busy={replaying} onClick={replay}>
          Replay
        </Button>
        <Button kind="text" onClick={() => setRecord(!record)} aria-expanded={record}>
          {record ? "Hide arithmetic and record" : "Arithmetic and record"}
        </Button>
      </div>
      {record
        ? h.checks.map((c) => (
            <div key={c.checkId} className="rev-check">
              <p className="rev-check-head">
                <span>{checkTitle(c.checkId)}</span> <StatusMark status={c.status} />
                {c.estimate ? <span className="label"> estimate</span> : null}
              </p>
              <ol className="workings">
                {c.arithmetic.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ol>
            </div>
          ))
        : null}
      {result ? <ReplayAnswer r={result} /> : null}
    </li>
  );
}

function Run({ g, rev, split }: { g: HistoryGroup<HistoryRow>; rev: number; split?: string }) {
  const [open, setOpen] = useState(false);
  const h = g.rows[0]!;
  return (
    <li className={`rev${h.allowed ? "" : " rev-refused"}`}>
      <div className="rev-head">
        <span className="rev-no num">{rev}</span>
        <StatusMark status={h.status} />
        <span className="rev-what">{`× ${g.rows.length} · ${h.allowed ? "may be approved" : "approval refused"} each time`}</span>
      </div>
      <p className="rev-meta">{`${groupSpan(g)} · ${groupBy(g)}`}</p>
      <p className="rev-change">{`Change: ${h.change}`}</p>
      {h.limits.map((l) => (
        <p key={`${l.checkId}-${l.name}`} className="rev-limit num">
          {limitText(l)}
        </p>
      ))}
      <p className="muted">{`From: ${groupSurfaces(g, runName)
        .map(([name, n]) => `${name} (${n})`)
        .join(", ")}`}</p>
      {split ? <p className="muted">{split}</p> : null}
      <Button kind="text" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide details" : `Details: each of the ${g.rows.length} runs, with hashes and Replay`}
      </Button>
      {open ? (
        <ul className="revs revs-nested">
          {g.rows.map((r) => (
            <Entry key={r.id} h={r} inRun />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function Revisions({ rows, mode }: { rows: HistoryRow[]; mode: "panel" | "context" }) {
  const [all, setAll] = useState(false);
  const limit = mode === "context" ? 3 : 10;
  const groups = groupRuns(rows);
  const shown = all ? groups : groups.slice(0, limit);
  return (
    <section className="panel-section">
      <h2 className="label section-title">{`Revisions · verdict history (${rows.length})`}</h2>
      <p className="muted">
        The audit trail: every check of this item, newest first, with who ran it, the change, the plant data and the engine it used. Checks in a row with
        the same result on the same data are grouped; Details lists each one. Replay re-runs a record to prove it.
      </p>
      {rows.length === 0 ? <p className="muted">No check recorded yet. The first save, re-check or workflow transition on this item starts the trail.</p> : null}
      <ul className="revs">
        {shown.map((g, i) => {
          const split = splitReason(g.rows[g.rows.length - 1]!, groups[i + 1]?.rows[0]);
          const rev = groups.length - i;
          return g.rows.length === 1 ? <Entry key={g.rows[0]!.id} h={g.rows[0]!} rev={rev} split={split} /> : <Run key={g.rows[0]!.id} g={g} rev={rev} split={split} />;
        })}
      </ul>
      {groups.length > limit ? (
        <Button kind="text" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${groups.length} entries`}
        </Button>
      ) : null}
    </section>
  );
}
