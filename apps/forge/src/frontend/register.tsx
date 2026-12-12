/** Jira admin page: the equipment register the checks run against, and its CSV import. */
import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  Heading,
  Inline,
  Label,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Strong,
  Text,
  TextArea,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { plainError, utc } from "./look";
import { Failure, Loading } from "./parts";
import { splitValueHint } from "./registerHints";
import { SampleData } from "./sample";

interface RegisterError {
  line: number;
  message: string;
}
interface Diff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: number;
}
interface State {
  status: "ready" | "importing";
  count?: number;
  at: string;
  by?: string;
  how: "seed" | "import";
}
interface ImportRecord {
  id: string;
  at: string;
  by?: string;
  outcome: "imported" | "failed";
  error?: string;
  oldHash?: string;
  newHash: string;
  count: number;
  diff: Diff;
}
interface Status {
  source: "bundled" | "sql";
  count?: number;
  state?: State;
  error?: string;
  imports?: ImportRecord[];
  importsError?: string;
}
interface Check {
  errors: RegisterError[];
  count?: number;
  diff?: Diff;
  suspect?: string[];
  outOfRange?: string[];
  dropped?: string[];
  currentError?: string;
  canImport: boolean;
}

const tags = (xs: string[]) => (xs.length > 12 ? `${xs.slice(0, 12).join(", ")} and ${xs.length - 12} more` : xs.join(", "));

function StatusBox({ s }: { s: Status }) {
  if (s.error) {
    return (
      <Failure
        title="The checks cannot read the register"
        reason={plainError(s.error)}
        next="Until it can be read, every check refuses approval. Import a clean register below; INSTALL.md (Import your own equipment register) has the columns."
      />
    );
  }
  if (s.source === "bundled") {
    return (
      <SectionMessage appearance="information" title={`Demo plant in use (${s.count ?? 0} items)`}>
        <Stack space="space.050">
          <Text>This install reads the bundled demo plant, so Import is off; Check shows what an import would change.</Text>
          <Text>Whoever deploys the app can switch it to a register of your own (INSTALL.md, "Import your own equipment register").</Text>
        </Stack>
      </SectionMessage>
    );
  }
  const st = s.state;
  return (
    <SectionMessage appearance={st?.status === "importing" ? "warning" : "success"} title={`Equipment register in use (${s.count ?? 0} items)`}>
      <Text>
        {st
          ? st.status === "importing"
            ? st.how === "seed"
              ? `Filling the register from the demo plant started ${utc(st.at)} and has not finished; every check refuses until it does. A fill that was cut off starts again by itself 15 minutes after it began, or import a register now.`
              : `An import started ${utc(st.at)} has not finished; every check refuses until an import completes.`
            : `Last ${st.how === "seed" ? "seeded from the demo plant" : "imported"} ${utc(st.at)}${st.by ? ` by account ${st.by}` : ""}.`
          : "Seeded from the demo plant."}
      </Text>
    </SectionMessage>
  );
}

const short = (h?: string) => (h ? h.slice(0, 12) : "unreadable");

const Note = ({ text }: { text: string }) => (
  <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
    <Text>{text}</Text>
  </Box>
);

function History({ s, onRetry }: { s: Status; onRetry: () => void }) {
  if (s.source !== "sql") {
    return <Note text="No imports: this install reads the bundled demo plant, which never changes. On an install that keeps its own register, every import is listed here." />;
  }
  if (s.importsError) {
    return (
      <Failure
        appearance="warning"
        title="The import history could not be read"
        reason={plainError(s.importsError)}
        next="The register in use is unaffected."
        onRetry={onRetry}
      />
    );
  }
  if (!s.imports?.length) {
    return <Note text="No imports recorded yet. Every import, and every one that failed, is recorded here with who ran it, what changed and the plant data before and after." />;
  }
  return (
    <Stack space="space.100">
      {s.imports.map((r) => (
        <Box key={r.id} padding="space.100" backgroundColor="color.background.neutral.subtle">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={r.outcome === "imported" ? "success" : "removed"} isBold={r.outcome !== "imported"}>
                {r.outcome === "imported" ? "IMPORTED" : "FAILED"}
              </Lozenge>
              <Text>
                <Strong>{r.outcome === "imported" ? `${r.count} items` : plainError(r.error ?? "No reason was recorded.")}</Strong>
              </Text>
              <Text>{`${utc(r.at)}${r.by ? ` · by account ${r.by}` : ""}`}</Text>
            </Inline>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="success">{`${r.diff.added.length} added`}</Lozenge>
              <Lozenge appearance="moved">{`${r.diff.changed.length} changed`}</Lozenge>
              <Lozenge appearance="removed">{`${r.diff.removed.length} removed`}</Lozenge>
            </Inline>
            {r.diff.changed.length ? <Text>{`Changed: ${tags(r.diff.changed)}`}</Text> : null}
            <Text>{`Plant data #${short(r.oldHash)} to #${short(r.newHash)}`}</Text>
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

function Register() {
  const [status, setStatus] = useState<Status | undefined>();
  const [csv, setCsv] = useState("");
  const [checked, setChecked] = useState<{ text: string; result: Check } | undefined>();
  const [busy, setBusy] = useState<"check" | "import" | "export" | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const [exported, setExported] = useState<string | undefined>();
  const [failure, setFailure] = useState<RegisterError[] | undefined>();
  // Check stays enabled on an empty box (ADS: don't disable a submit button); clicking it says what to do.
  const [emptyHint, setEmptyHint] = useState(false);

  const [loadError, setLoadError] = useState<string | undefined>();

  const refresh = () => invoke("registerStatus").then((s) => setStatus(s as Status));
  // A refused call (not a Jira administrator, or Jira could not say) must not leave the page spinning.
  const firstLoad = () => {
    setLoadError(undefined);
    refresh().catch((err: unknown) => setLoadError(plainError(err)));
  };
  useEffect(firstLoad, []);

  // A call that fails (an error, or Forge's time limit on a large register) must
  // never leave the button spinning or the old status on screen: say so, and
  // read the status again, which shows a register left refusing checks.
  const failed = (what: string, err: unknown) =>
    setFailure([{ line: 0, message: `${what} did not finish: ${plainError(err)}` }]);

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
      setChecked({ text: csv, result: (await invoke("registerCheck", { csv })) as Check });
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
      const r = (await invoke("registerImport", { csv })) as { errors: RegisterError[]; state?: State; historyError?: string };
      if (r.errors.length) setFailure(r.historyError ? [...r.errors, { line: 0, message: r.historyError }] : r.errors);
      else {
        setDone(
          `Imported ${r.state?.count ?? 0} items. Every check from now on runs against this register.` +
            (r.historyError ? ` Warning: ${r.historyError}, so this import is not in the list below.` : ""),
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
      const r = (await invoke("registerExport")) as { csv?: string; error?: string };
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
    <Stack space="space.200">
      {/* No page heading: Jira already prints the page title ("Margin equipment register") above the app. */}
      <Text>
        The design data every check runs against. Keep it current by exporting your equipment register (or editing the one below) as CSV with the columns
        tag, kind, name, field, value, unit, source, ref: one row per value. Whoever owns the plant's design data (usually process safety or document
        control) imports it here after each change to the register.
      </Text>
      <Heading size="small">Register in use</Heading>
      {status ? (
        <StatusBox s={status} />
      ) : loadError ? (
        <Failure
          title="The register could not be shown"
          reason={loadError}
          next="This page is for Jira administrators. If you are one, try again; the register itself is unchanged."
          onRetry={firstLoad}
        />
      ) : (
        <Loading text="Reading the register in use..." />
      )}
      <Heading size="small">Check and import a register</Heading>
      {/* Uncontrolled (defaultValue): a controlled UI Kit field round-trips every keystroke through the bridge and drops characters when typing fast. */}
      <Label labelFor="register-csv">Register as CSV, one row per value, comma-separated</Label>
      <TextArea id="register-csv" name="csv" placeholder="tag,kind,name,field,value,unit,source,ref" defaultValue="" onChange={(e) => {
          setCsv(e.target.value);
          if (e.target.value.trim()) setEmptyHint(false);
        }}
      />
      {/* In an Inline so each button keeps its own width, as in the panel. */}
      <Inline>
        <ButtonGroup>
          <LoadingButton appearance="primary" isLoading={busy === "check"} onClick={check}>
            Check
          </LoadingButton>
          <LoadingButton
            appearance="warning"
            isLoading={busy === "import"}
            isDisabled={!ready || !result?.canImport}
            onClick={doImport}
          >
            Import
          </LoadingButton>
          <LoadingButton isLoading={busy === "export"} onClick={doExport}>
            Show the register in use as CSV
          </LoadingButton>
        </ButtonGroup>
      </Inline>
      {emptyHint ? (
        <SectionMessage appearance="information">
          <Text>
            Paste a register first: CSV with the columns tag, kind, name, field, value, unit, source, ref, one row per value. To start from the one in
            use, click Show the register in use as CSV and copy it into the box.
          </Text>
        </SectionMessage>
      ) : null}
      {exported && <CodeBlock language="text" text={exported} />}
      {exported && (
        <Inline>
          <Button appearance="subtle" onClick={() => setExported(undefined)}>
            Hide the CSV
          </Button>
        </Inline>
      )}
      {done && (
        <SectionMessage appearance="success" title="Imported">
          <Text>{done}</Text>
        </SectionMessage>
      )}
      {failure && (
        <SectionMessage appearance="error" title="Not imported">
          <List type="unordered">
            {failure.map((e, i) => (
              <ListItem key={i}>{e.line ? `Line ${e.line}: ${e.message}` : e.message}</ListItem>
            ))}
          </List>
        </SectionMessage>
      )}
      {result && result.errors.length > 0 && (
        <SectionMessage appearance="error" title={`${result.errors.length} problem${result.errors.length === 1 ? "" : "s"}: nothing will be imported`}>
          <List type="unordered">
            {result.errors.map((e, i) => (
              <ListItem key={i}>{`Line ${e.line}: ${e.message}`}</ListItem>
            ))}
          </List>
          {splitValueHint(result.errors) ? <Text>{splitValueHint(result.errors)}</Text> : null}
        </SectionMessage>
      )}
      {ready && result.suspect && result.suspect.length > 0 && (
        <SectionMessage
          appearance="warning"
          title={`${result.suspect.length} value${result.suspect.length === 1 ? "" : "s"} moved ten times or more: check the unit before importing`}
        >
          <List type="unordered">
            {result.suspect.map((line, i) => (
              <ListItem key={i}>{line}</ListItem>
            ))}
          </List>
          <Text>A specific gravity entered as kg/m3, or psi entered as barg, would let a change through that should be refused.</Text>
        </SectionMessage>
      )}
      {ready && result.outOfRange && result.outOfRange.length > 0 && (
        <SectionMessage
          appearance="warning"
          title={`${result.outOfRange.length} value${result.outOfRange.length === 1 ? "" : "s"} outside the usual range for a liquid: check the unit before importing`}
        >
          <List type="unordered">
            {result.outOfRange.map((line, i) => (
              <ListItem key={i}>{line}</ListItem>
            ))}
          </List>
          <Text>Nothing is on record to compare these with, and only a liquid near its critical point reaches such values. A compressibility copied per psi, or a bulk modulus in GPa written as MPa, would make a line closed in look safe.</Text>
        </SectionMessage>
      )}
      {ready && result.dropped && result.dropped.length > 0 && (
        <SectionMessage
          appearance="warning"
          title={`${result.dropped.length} value${result.dropped.length === 1 ? "" : "s"} on record not in this import: check nothing was left out`}
        >
          <List type="unordered">
            {result.dropped.map((line, i) => (
              <ListItem key={i}>{line}</ListItem>
            ))}
          </List>
          <Text>A check takes a missing alarm, trip or operating limit as absent, and compares no relief valve the register does not name.</Text>
        </SectionMessage>
      )}
      {ready && result.diff && (
        <SectionMessage appearance="information" title={`Reads cleanly: ${result.count} items`}>
          <Stack space="space.050">
            <Inline space="space.100">
              <Lozenge appearance="success">{`${result.diff.added.length} added`}</Lozenge>
              <Lozenge appearance="moved">{`${result.diff.changed.length} changed`}</Lozenge>
              <Lozenge appearance="removed">{`${result.diff.removed.length} removed`}</Lozenge>
              <Lozenge>{`${result.diff.unchanged} unchanged`}</Lozenge>
            </Inline>
            {result.diff.added.length > 0 && <Text>{`Added: ${tags(result.diff.added)}`}</Text>}
            {result.diff.changed.length > 0 && <Text>{`Changed: ${tags(result.diff.changed)}`}</Text>}
            {result.diff.removed.length > 0 && <Text>{`Removed: ${tags(result.diff.removed)}`}</Text>}
            {result.currentError && <Text>{`The register in use could not be read (${result.currentError}), so every item counts as added.`}</Text>}
            {!result.canImport && (
              <Text>
                <Strong>Import is off:</Strong> this install reads the bundled demo plant. The counts above are what an import would change.
              </Text>
            )}
            {result.canImport && <Text>Items approved before an import show "Plant data changed since approval" in their panel, and "Approved on older plant data" in the plant explorer.</Text>}
          </Stack>
        </SectionMessage>
      )}
      <Heading size="small">Import history</Heading>
      {status ? (
        <History s={status} onRetry={() => refresh().catch((err: unknown) => setLoadError(plainError(err)))} />
      ) : loadError ? (
        <Note text="Shown once the register in use can be read." />
      ) : (
        <Loading text="Reading the import history..." />
      )}
      <SampleData />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Register />
  </React.StrictMode>,
);
