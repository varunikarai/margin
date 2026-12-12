/** The "Sample data" part of the Margin admin page: what setup made, remove it, make it again. */
import React, { useEffect, useState } from "react";
import { Button, ButtonGroup, Heading, List, ListItem, LoadingButton, SectionMessage, Stack, Strong, Text } from "@forge/react";
import { invoke } from "@forge/bridge";
import { plainError, utc } from "./look";
import { Loading } from "./parts";

interface Item {
  slot: string;
  key: string;
  summary: string;
}
interface SetupStatus {
  at: string;
  running?: boolean;
  projectKey?: string;
  notes: string[];
  failed: string[];
  seconds?: number;
}
interface Status {
  projectKey: string;
  ours: boolean;
  items: Item[];
  removedAt?: string;
  setup?: SetupStatus;
  setupError?: string;
}
interface Removed {
  projectKey: string;
  deleted: Item[];
  gone: Item[];
  kept: (Item & { reason: string })[];
  error?: string;
}

function SetupLine({ s }: { s?: SetupStatus }) {
  if (!s) return <Text>No setup run is on record since this install.</Text>;
  const when = utc(s.at);
  return (
    <Stack space="space.050">
      <Text>
        {s.running
          ? `Setup is running (started ${when}). Refresh in a minute.`
          : `Last setup run: ${when}, ${s.seconds?.toFixed(1) ?? "?"} s, project ${s.projectKey ?? "none"}${s.failed.length ? `; failed: ${s.failed.join(", ")} (retried a minute later)` : "; every step worked"}.`}
      </Text>
      {s.notes.length > 0 && (
        <List type="unordered">
          {s.notes.map((n) => (
            <ListItem key={n}>{n}</ListItem>
          ))}
        </List>
      )}
    </Stack>
  );
}

export function SampleData() {
  const [status, setStatus] = useState<Status | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"remove" | "recreate" | undefined>();
  const [said, setSaid] = useState<{ appearance: "success" | "warning" | "error"; text: string; kept?: string[] } | undefined>();

  const refresh = () =>
    invoke("sampleStatus")
      .then((s) => {
        setStatus(s as Status);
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
      const r = (await invoke("removeSample", { confirm: "remove" })) as Removed;
      if (r.error) setSaid({ appearance: "error", text: r.error });
      else {
        // Jira can serve the project properties from before the removal for a moment, so the
        // list is set from what the removal did rather than read again at once.
        removed = true;
        setStatus((s) => (s ? { ...s, items: r.kept, removedAt: new Date().toISOString() } : s));
        setSaid({
          appearance: r.kept.length ? "warning" : "success",
          text:
            `Removed ${r.deleted.length} sample item${r.deleted.length === 1 ? "" : "s"} from ${r.projectKey}` +
            (r.gone.length ? ` (${r.gone.length} already gone)` : "") +
            ". The project, its workflow and the datasheet pages in Confluence stay.",
          kept: r.kept.map((k) => `${k.key} kept: ${k.reason}`),
        });
      }
    } catch (err) {
      setSaid({ appearance: "error", text: `Removal did not finish: ${plainError(err)}. Refresh to see what is left.` });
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
      const r = (await invoke("recreateSample")) as { queued: boolean; error?: string };
      setSaid(
        r.queued
          ? { appearance: "success", text: "Setup is re-creating the sample. It takes about a minute; refresh to see the new items." }
          : { appearance: "error", text: r.error ?? "The setup run could not be queued." },
      );
    } catch (err) {
      setSaid({ appearance: "error", text: `Re-create did not start: ${plainError(err)}` });
    } finally {
      setBusy(undefined);
      await refresh();
    }
  };

  return (
    <Stack space="space.150">
      <Heading size="small">Sample data</Heading>
      {error ? (
        <SectionMessage appearance="error" title="The sample data could not be read">
          <Text>{error}</Text>
        </SectionMessage>
      ) : !status ? (
        <Loading text="Reading the sample data..." />
      ) : (
        <Stack space="space.100">
          {status.ours ? (
            <Text>
              Setup made these work items in <Strong>{status.projectKey}</Strong> so you can try Margin. Removing them deletes only items Margin marked as
              its own sample; the project, its workflow and every other item stay.
            </Text>
          ) : (
            <Text>Project {status.projectKey} was not set up by Margin, so there is no sample here to remove.</Text>
          )}
          {status.removedAt && <Text>{`Sample removed ${utc(status.removedAt)}. An upgrade will not bring it back; re-create it below.`}</Text>}
          {status.items.length > 0 && (
            <List type="unordered">
              {status.items.map((i) => (
                <ListItem key={i.key}>{`${i.key}: ${i.summary}`}</ListItem>
              ))}
            </List>
          )}
          <SetupLine s={status.setup} />
          {said && (
            <SectionMessage appearance={said.appearance}>
              <Text>{said.text}</Text>
              {said.kept?.map((k) => (
                <Text key={k}>{k}</Text>
              ))}
            </SectionMessage>
          )}
          {confirming ? (
            <SectionMessage appearance="warning" title={`Delete ${status.items.length} sample work items from ${status.projectKey}?`}>
              <Stack space="space.100">
                <Text>Deleted work items cannot be restored. Re-create makes new ones with new keys.</Text>
                <ButtonGroup>
                  <LoadingButton appearance="danger" isLoading={busy === "remove"} onClick={remove}>
                    Delete sample items
                  </LoadingButton>
                  <Button appearance="subtle" onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </ButtonGroup>
              </Stack>
            </SectionMessage>
          ) : (
            <ButtonGroup>
              {status.ours && status.items.length > 0 && <Button onClick={() => setConfirming(true)}>Remove sample data</Button>}
              <LoadingButton isLoading={busy === "recreate"} onClick={recreate}>
                Re-create sample data
              </LoadingButton>
              <Button appearance="subtle" onClick={() => void refresh()}>
                Refresh
              </Button>
            </ButtonGroup>
          )}
        </Stack>
      )}
    </Stack>
  );
}
