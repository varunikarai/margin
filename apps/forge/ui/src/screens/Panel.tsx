/**
 * The issue panel and the issue context: one component, two modes. The order is fixed, the
 * verdict before the evidence and the evidence before the actions:
 * header, annunciator, the backend's sentence and next step, notices, the sheet (path drawing,
 * the governing limit dimensioned, workings and stamp), every limit checked, approval, actions,
 * revisions, equipment history. Every sentence and number comes from the resolver or gauge().
 */
import { events, requestJira, view } from "@forge/bridge";
import { useCallback, useEffect, useState } from "react";
import { CHECK_NAMES } from "../../../src/frontend/gauge";
import { groupRuns } from "../../../src/frontend/historyGroups";
import { approvalText, clockNotice, plainError } from "../../../src/frontend/look";
import { editAction, isIncidentItem, neededFields, savedNote } from "../../../src/frontend/next";
import { api } from "../data";
import { Annunciator } from "../parts/Annunciator";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import { DimensionStrip } from "../parts/DimensionStrip";
import { governing } from "../parts/governing";
import { LimitBar } from "../parts/LimitBar";
import { PathDrawing } from "../parts/PathDrawing";
import { Sheet } from "../parts/Sheet";
import { StackUp } from "../parts/StackUp";
import { Stamp } from "../parts/Stamp";
import { Workings } from "../parts/Workings";
import type { PanelData } from "../types";
import { useVerdictMotion } from "../useVerdictMotion";
import { ChangeForm } from "./ChangeForm";
import { EquipmentHistory } from "./EquipmentHistory";
import { Arithmetic, InputRow, NumberHelp } from "./Maths";
import { MocPackage } from "./MocPackage";
import { Revisions } from "./Revisions";
import "./panel.css";

export type Mode = "panel" | "context";

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const FROM: Record<string, string> = {
  C2: "as C2 (pump shutoff pressure) read them",
  C5: "as C5 (relief basis) read them",
  C6: "as C6 (trapped-liquid thermal expansion) read them",
  register: "from the equipment register: no check read this item for this change",
};

/** The work item's key, from the bridge context. */
function useIssueKey(): string | undefined {
  const [key, setKey] = useState<string | undefined>();
  useEffect(() => {
    view
      .getContext()
      .then((c) => setKey((c as { extension?: { issue?: { key?: string } } }).extension?.issue?.key))
      .catch(() => undefined);
  }, []);
  return key;
}

/** Whether this work item records an incident (next.ts isIncidentItem), read only when it has no change. */
function useIncident(ask: boolean, key: string | undefined): boolean {
  const [incident, setIncident] = useState(false);
  useEffect(() => {
    if (!ask || !key) return;
    let live = true;
    requestJira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,issuetype`)
      .then(async (r) => {
        if (!r.ok) return;
        const j = (await r.json()) as { fields?: { summary?: string; issuetype?: { name?: string } } };
        if (live) setIncident(isIncidentItem({ type: j.fields?.issuetype?.name, summary: j.fields?.summary }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ask, key]);
  return incident;
}

function Lock({ open }: { open: boolean }) {
  return (
    <svg className="lock" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="2.5" y="7" width="11" height="8" rx="1" />
      <path d={open ? "M5 7 V4.5 a3 3 0 0 1 6 0" : "M5 7 V4.5 a3 3 0 0 1 6 0 V7"} fill="none" />
    </svg>
  );
}

function Empty({ title, text, action }: { title: string; text: string; action: { label: string; primary: boolean; onClick: () => void } }) {
  return (
    <div className="empty">
      <h2 className="empty-title">{title}</h2>
      <p>{text}</p>
      <Button kind={action.primary ? "primary" : "text"} onClick={action.onClick}>
        {action.label}
      </Button>
    </div>
  );
}

export function Panel({ mode }: { mode: Mode }) {
  const [data, setData] = useState<PanelData | null>(null);
  const [editing, setEditing] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [saved, setSaved] = useState<string | undefined>();
  const [replays, setReplays] = useState(0);
  const [showMaths, setShowMaths] = useState(false);
  const [node, setNode] = useState<string | null>(null);
  const issueKey = useIssueKey();

  const load = useCallback(
    () =>
      api.getPanel().then(
        (r) => setData(r),
        (e: unknown) => setData({ error: `The check could not run: ${plainError(e)}` }),
      ),
    [],
  );
  useEffect(() => {
    void load();
    // A transition or another edit on the work item: show the new verdict and history entry.
    const sub = events.on("JIRA_ISSUE_CHANGED", () => void load());
    return () => {
      void sub.then((s) => s.unsubscribe());
    };
  }, [load]);

  const a = data?.assessment ?? null;
  const incident = useIncident(!!data && !data.error && !a, issueKey);
  const firstTime = useVerdictMotion(a ? `${data?.history?.[0]?.changeHash ?? a.computedAt}:${a.status}` : null);
  const animate = firstTime || replays > 0;

  if (!data) {
    return (
      <main className={`screen panel panel-${mode}`}>
        <Sheet title="Margin · change check">
          <p className="sheet-main">Checking…</p>
        </Sheet>
      </main>
    );
  }
  if (data.error) {
    return (
      <main className={`screen panel panel-${mode}`}>
        <Banner
          tone="error"
          title="Margin could not check this work item"
          onRetry={() => {
            setData(null);
            void load();
          }}
        >
          <p>{plainError(data.error)}</p>
          <p>Nothing was recorded and no approval was changed. Try again; if it keeps failing, a Jira administrator can find the full error in the app's logs.</p>
        </Banner>
      </main>
    );
  }

  const equipment = data.equipment ?? [];
  const history = data.history ?? [];
  const warnings = (data.warnings ?? []).map((w, i) => (
    <Banner key={i} tone="warning">
      <p>{plainError(w)}</p>
    </Banner>
  ));
  const onRecheck = async () => {
    setSaved(undefined);
    setRechecking(true);
    try {
      const r = await api.recheck();
      if (r.error) setData({ ...data, warnings: [plainError(r.error)] });
      else {
        setData({ ...data, ...r, warnings: r.warnings });
        setReplays((n) => n + 1);
      }
    } catch (e) {
      setData({ ...data, warnings: [`The re-check could not run: ${plainError(e)}. The verdict shown is the last one computed.`] });
    } finally {
      setRechecking(false);
    }
  };
  const onSaved = (d: PanelData) => {
    if (d.assessment) setSaved(savedNote(data.assessment, d.assessment));
    setData({ ...data, ...d });
    setEditing(false);
    setReplays((n) => n + 1);
  };

  if (editing) {
    return (
      <main className={`screen panel panel-${mode}`}>
        <ChangeForm
          equipment={equipment}
          initial={data.proposal ?? {}}
          needed={neededFields(data.assessment)}
          onSaved={onSaved}
          onCancel={() => setEditing(false)}
        />
      </main>
    );
  }

  if (!a) {
    return (
      <main className={`screen panel panel-${mode}`}>
        <Annunciator status={null} />
        {incident ? (
          <Empty
            title="An incident, not a change"
            text="This work item records an incident. Margin checks plant changes, so there is nothing to check here; the incident shows in the equipment history of every change to the equipment it names. Propose the change that answers it on its own work item."
            action={{ label: "Record a change here anyway", primary: false, onClick: () => setEditing(true) }}
          />
        ) : (
          <Empty
            title="No plant change recorded"
            text={`Describe the change on this work item. Margin checks it against the design limits of the equipment it affects, from ${
              equipment.length ? `the ${equipment.length}-item equipment register` : "the equipment register"
            }, before anyone can approve it.`}
            action={{ label: "Propose a change", primary: true, onClick: () => setEditing(true) }}
          />
        )}
        {warnings}
        <Revisions rows={history} mode={mode} />
        <EquipmentHistory collapsed={mode === "context"} />
      </main>
    );
  }

  const gov = governing(a);
  const decided = gov ? a.checks.find((c) => c.checkId === gov.checkId) : (a.checks.find((c) => c.status === a.status) ?? a.checks[0]);
  // The stamp names the check that set the verdict: the governing one when it did, else the first that did
  // (MOC-26 needs review because of C1, while its governing limit is C2's, within).
  const stamped = (decided?.status === a.status ? decided : a.checks.find((c) => c.status === a.status)) ?? decided;
  const stackUp = gov?.checkId === "B7";
  const govTag = gov && data.map ? data.map.nodes.find((n) => gov.name.startsWith(`${n.tag} `))?.tag : undefined;
  const clock = data.clock ? clockNotice(data.clock, data.proposal?.expiry) : undefined;
  const edit = editAction(a);
  const limits = gov ? [gov, ...a.limits.filter((l) => !(l.checkId === gov.checkId && l.name === gov.name))] : a.limits;
  const picked = node ? data.map?.nodes.find((n) => n.tag === node) : undefined;
  const workings = decided ? <Workings lines={decided.arithmetic} refused={!a.allowed && decided.status === a.status} animate={animate} /> : null;

  return (
    <main className={`screen panel panel-${mode}`}>
      <header className="panel-head">
        <span className="label">Margin · change check</span>
        {issueKey ? <span className="num panel-key">{issueKey}</span> : null}
      </header>
      {data.proposal?.assetTag ? (
        <p className="panel-change">
          <span className="num">{data.proposal.assetTag}</span>
          {` · ${data.proposal.changeType === "temporary" ? `temporary${data.proposal.expiry ? `, until ${data.proposal.expiry}` : ""}` : "permanent"}`}
          {data.proposal.description ? ` · ${data.proposal.description}` : ""}
        </p>
      ) : null}

      <Annunciator status={a.status} />

      <div className="panel-sentence">
        <p className="panel-headline">{a.headline}</p>
        {data.next && gov ? (
          <p className="panel-next">
            <strong>Next: </strong>
            {data.next}
          </p>
        ) : null}
      </div>
      {saved ? (
        <Banner tone="info">
          <p>{saved}</p>
        </Banner>
      ) : null}
      {data.clock && clock ? (
        <Banner tone={data.clock.stillOverdue ? "error" : "info"} title={clock.title}>
          <p>{clock.text}</p>
          <p className="num">{clock.record}</p>
        </Banner>
      ) : null}
      {data.notice ? (
        <Banner tone={data.notice.appearance} title={data.notice.title}>
          <p>{data.notice.text}</p>
        </Banner>
      ) : null}
      {warnings}
      <NumberHelp limits={a.limits} initiallyOpen={false} />

      <Sheet key={replays} title={data.map?.title ?? (decided ? (CHECK_NAMES[decided.checkId] ?? decided.checkId) : "Check")} mark={`REV ${groupRuns(history).length}`} grid>
        <div className="sheet-stack">
          {data.map ? (
            <PathDrawing
              map={data.map}
              governingTag={govTag}
              value={gov && govTag && !stackUp ? `${gov.value.toFixed(2)} ${gov.unit}` : undefined}
              animate={animate}
              onNode={(t) => setNode(node === t ? null : t)}
            />
          ) : null}
          {/* The drawing's own sentence: on a joint (B7) refusal it is the only place that says why a path of passing items is refused. */}
          {data.map?.line ? <p className="path-line">{data.map.line}</p> : null}
          {picked ? (
            <div className="node-detail">
              <p className="node-detail-title num">{[picked.tag, picked.word, ...picked.lines].filter(Boolean).join(" · ")}</p>
              <p className="muted">{`Inputs ${FROM[picked.from] ?? `as ${picked.from} read them`}:`}</p>
              {picked.inputs.length ? (
                <ul className="input-list">
                  {picked.inputs.map((v) => (
                    <InputRow key={v.name} v={v} />
                  ))}
                </ul>
              ) : (
                <p className="muted">No value on record for this item.</p>
              )}
            </div>
          ) : null}
          {gov ? (
            stackUp ? (
              <StackUp line={gov} check={gov.check} keys={a.together ?? []} arithmetic={decided?.arithmetic ?? []} animate={animate} />
            ) : (
              <DimensionStrip line={gov} check={gov.check} animate={animate} />
            )
          ) : (
            <p className="sheet-main">{data.next}</p>
          )}
          <div className="sheet-foot">
            <div className="sheet-workings">{!stackUp && (mode === "panel" || showMaths) ? workings : null}</div>
            {stamped ? <Stamp status={a.status} checkId={stamped.checkId} animate={animate} /> : null}
          </div>
          <Button kind="secondary" onClick={() => setShowMaths(!showMaths)} aria-expanded={showMaths}>
            {showMaths ? "Hide the maths" : "Show the maths"}
          </Button>
          {showMaths ? <Arithmetic a={a} /> : null}
        </div>
      </Sheet>

      {limits.length > 0 ? (
        <section className="panel-section">
          <h2 className="label section-title">Every limit checked</h2>
          <div className="limit-list">
            {limits.map((l) => (
              <LimitBar key={`${l.checkId}-${l.name}`} line={l} check={a.checks.find((c) => c.checkId === l.checkId)} />
            ))}
          </div>
        </section>
      ) : null}

      <div className={`approve-row${a.allowed ? "" : " approve-refused"}`}>
        <Lock open={a.allowed} />
        <span className="label">Approve in Jira</span>
        <strong>{sentence(approvalText(a.allowed))}</strong>
      </div>

      <div className="panel-actions">
        <Button
          kind={edit.primary ? "primary" : "secondary"}
          onClick={() => {
            setSaved(undefined);
            setEditing(true);
          }}
        >
          {edit.label}
        </Button>
        <Button kind="secondary" busy={rechecking} onClick={onRecheck}>
          Re-check
        </Button>
      </div>
      <MocPackage known={data.mocPackage} onWritten={() => void load()} />

      <Revisions rows={history} mode={mode} />
      <EquipmentHistory tag={data.proposal?.assetTag} collapsed={mode === "context"} />
    </main>
  );
}
