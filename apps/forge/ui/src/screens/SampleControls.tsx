/** The "Sample data" part of the Margin admin page: what setup made, remove it, make it again. Words as in the UI Kit page. */
import { useEffect, useState } from "react";
import { plainError, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import type { SampleStatus, SetupStatus } from "../types";

function SetupLine({ s }: { s?: SetupStatus }) {
  if (!s) return <p className="muted">No setup run is on record since this install.</p>;
  const when = utc(s.at);
  return (
    <>
      <p className="muted">
        {s.running
          ? `Setup is running (started ${when}). Refresh in a minute.`
          : `Last setup run: ${when}, ${s.seconds?.toFixed(1) ?? "?"} s, project ${s.projectKey ?? "none"}${
              s.failed.length ? `; failed: ${s.failed.join(", ")} (retried a minute later)` : "; every step worked"
            }.`}
      </p>
      {s.notes.length > 0 ? (
        <ul className="banner-list">
          {s.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

type Said = { tone: "success" | "warning" | "error"; text: string; kept?: string[] };

export function SampleControls() {
  const [status, setStatus] = useState<SampleStatus | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"remove" | "recreate" | undefined>();
  const [said, setSaid] = useState<Said | undefined>();

  const refresh = () =>
    api
      .sampleStatus()
      .then((s) => {
        setStatus(s);
        setError(undefined);
      })
      .catch((err: unknown) => setError(plainError(err)));
  useEffect(() => {
    void refresh();
  }, []);

  const remove = async () => {
    let removed = false;
    setBusy("remove");
    setSaid(undefined);
    try {
      const r = await api.removeSample();
      if (r.error) setSaid({ tone: "error", text: r.error });
      else {
        // Jira can serve the project properties from before the removal for a moment, so the
        // list is set from what the removal did rather than read again at once.
        removed = true;
        setStatus((s) => (s ? { ...s, items: r.kept, removedAt: new Date().toISOString() } : s));
        setSaid({
          tone: r.kept.length ? "warning" : "success",
          text:
            `Removed ${r.deleted.length} sample item${r.deleted.length === 1 ? "" : "s"} from ${r.projectKey}` +
            (r.gone.length ? ` (${r.gone.length} already gone)` : "") +
            ". The project, its workflow and the datasheet pages in Confluence stay.",
          kept: r.kept.map((k) => `${k.key} kept: ${k.reason}`),
        });
      }
    } catch (err) {
      setSaid({ tone: "error", text: `Removal did not finish: ${plainError(err)}. Refresh to see what is left.` });
    } finally {
      setBusy(undefined);
      setConfirming(false);
      if (!removed) await refresh();
    }
  };

  const recreate = async () => {
    setBusy("recreate");
    setSaid(undefined);
    try {
      const r = await api.recreateSample();
      setSaid(
        r.queued
          ? { tone: "success", text: "Setup is re-creating the sample. It takes about a minute; refresh to see the new items." }
          : { tone: "error", text: r.error ?? "The setup run could not be queued." },
      );
    } catch (err) {
      setSaid({ tone: "error", text: `Re-create did not start: ${plainError(err)}` });
    } finally {
      setBusy(undefined);
      await refresh();
    }
  };

  return (
    <section className="reg-section">
      <h2 className="label section-title">Sample data</h2>
      {error ? (
        <Banner tone="error" title="The sample data could not be read">
          <p>{error}</p>
        </Banner>
      ) : !status ? (
        <p className="muted">Reading the sample data…</p>
      ) : (
        <>
          {status.ours ? (
            <p>
              Setup made these work items in <strong>{status.projectKey}</strong> so you can try Margin. Removing them deletes only items Margin marked as its
              own sample; the project, its workflow and every other item stay.
            </p>
          ) : (
            <p>{`Project ${status.projectKey} was not set up by Margin, so there is no sample here to remove.`}</p>
          )}
          {status.removedAt ? <p>{`Sample removed ${utc(status.removedAt)}. An upgrade will not bring it back; re-create it below.`}</p> : null}
          {status.items.length > 0 ? (
            <ul className="banner-list">
              {status.items.map((i) => (
                <li key={i.key}>{`${i.key}: ${i.summary}`}</li>
              ))}
            </ul>
          ) : null}
          <SetupLine s={status.setup} />
          {said ? (
            <Banner tone={said.tone} alert={said.tone !== "success"}>
              <p>{said.text}</p>
              {said.kept?.map((k) => (
                <p key={k}>{k}</p>
              ))}
            </Banner>
          ) : null}
          {confirming ? (
            <Banner tone="warning" title={`Delete ${status.items.length} sample work items from ${status.projectKey}?`}>
              <p>Deleted work items cannot be restored. Re-create makes new ones with new keys.</p>
              <div className="reg-actions">
                <Button kind="primary" busy={busy === "remove"} onClick={remove}>
                  Delete sample items
                </Button>
                <Button kind="text" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            </Banner>
          ) : (
            <div className="reg-actions">
              {status.ours && status.items.length > 0 ? (
                <Button kind="secondary" onClick={() => setConfirming(true)}>
                  Remove sample data
                </Button>
              ) : null}
              <Button kind="secondary" busy={busy === "recreate"} onClick={recreate}>
                Re-create sample data
              </Button>
              <Button kind="text" onClick={() => void refresh()}>
                Refresh
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
