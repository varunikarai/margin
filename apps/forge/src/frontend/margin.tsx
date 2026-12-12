/**
 * The Margin view, shared by the issue panel and the issue context panel:
 * the verdict and what to do next, the change form, the arithmetic, and the
 * verdict history with replay. Any change can be entered here; nothing about
 * the demo items is special.
 */

import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  ButtonGroup,
  Code,
  DatePicker,
  EmptyState,
  Heading,
  ErrorMessage,
  HelperMessage,
  Inline,
  Label,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  RadioGroup,
  SectionMessage,
  Select,
  Stack,
  Strong,
  Text,
  Textfield,
  User,
  xcss,
} from "@forge/react";
import { events, invoke, requestJira, view } from "@forge/bridge";
import { gauge } from "./gauge";
import { type HistoryGroup, groupBy, groupRuns, groupSpan, groupSurfaces, splitReason } from "./historyGroups";
import { magnitudeWarning } from "./magnitude";
import { NEEDED_TEXT, editAction, isIncidentItem, neededFields, savedNote, shutoffHeadHelper } from "./next";
import { approvalText, clockNotice, plainError, utc, type Source, type Status } from "./look";
import { Failure, InputRow, Loading, NumberHelp, StatusLozenge } from "./parts";
import { PlantMapView } from "./plantMap";
import type { PlantMap } from "./plantMapSvg";

interface Assessment {
  status: Status;
  allowed: boolean;
  headline: string;
  limits: { checkId: string; name: string; value: number; limit: number; unit: string; exceeded: boolean; carriedBy?: string }[];
  checks: { checkId: string; status: Status; arithmetic: string[]; notes: string[]; estimate: boolean; formulaVersion: string; maths?: Maths }[];
  engineVersion: string;
  computedAt: string;
}

interface EquipmentOption {
  tag: string;
  kind: string;
  label: string;
  current: Record<string, string>;
}

type Proposal = Record<string, string | undefined>;

interface MathsValue {
  name: string;
  value: string;
  unit: string;
  source?: Source;
  ref?: string;
}

/** One check redone by hand: backend/core/maths.ts. */
interface Maths {
  formula: string;
  inputs: MathsValue[];
  results: MathsValue[];
  citations: string[];
}

interface LimitLine {
  checkId: string;
  name: string;
  value: number;
  limit: number;
  unit: string;
  exceeded: boolean;
  carriedBy?: string;
}

interface HistoryRow {
  id: string;
  at: string;
  surface: string;
  accountId?: string;
  transition?: { from?: string; to?: string };
  status: Status;
  allowed: boolean;
  headline: string;
  change: string;
  changeHash: string;
  plantHash: string;
  engineVersion: string;
  formulas: string;
  limits: LimitLine[];
  checks: { checkId: string; status: Status; estimate: boolean; arithmetic: string[] }[];
}

interface Notice {
  appearance: "error" | "warning";
  title: string;
  text: string;
}

interface PackageRef {
  url: string;
  title: string;
  at: string;
  wroteAs: "user" | "app";
  verdict: string;
  version?: number;
  warnings?: string[];
}

interface PackageResult extends PackageRef {
  outcome?: "created" | "updated" | "unchanged";
  version?: number;
  fallbackReason?: string;
  warnings?: string[];
  error?: string;
}

interface ClockFlag {
  at: string;
  line: string;
  stillOverdue: boolean;
}

interface PanelData {
  mocPackage?: PackageRef | null;
  clock?: ClockFlag | null;
  equipment?: EquipmentOption[];
  proposal?: Proposal | null;
  assessment?: Assessment | null;
  map?: PlantMap | null;
  next?: string;
  notice?: Notice;
  approvedAt?: string;
  history?: HistoryRow[];
  warnings?: string[];
  error?: string;
}

interface ReplayResult {
  error?: string;
  recorded?: Status;
  reproduced?: boolean;
  differences?: string[];
  replayed?: { status: Status; allowed: boolean };
  today?: { status: Status; allowed: boolean; headline: string };
  todayMatches?: boolean;
  plantChangedSince?: boolean;
}

const CHECK_NAMES: Record<string, string> = {
  C1: "Replacement in kind",
  C2: "Pump shutoff pressure",
  C3: "Setpoint ordering",
  C4: "Temporary-change clock",
  C5: "Relief basis",
  C6: "Trapped-liquid thermal expansion",
  B7: "Together with approved changes",
  INPUT: "Input",
  UNITS: "Units against the record",
};

/** "Replacement in kind (C1)": the name first, the code in brackets for the auditor, as the gauge titles have it. */
const checkTitle = (id: string) => (CHECK_NAMES[id] && id !== "INPUT" && id !== "UNITS" ? `${CHECK_NAMES[id]} (${id})` : (CHECK_NAMES[id] ?? id));

// Mirrors PROPOSAL_FIELDS in backend/core/proposal.ts (the frontend bundle does not import the backend).
const PROTECTED_KINDS = ["vessel", "exchanger", "line"];
// Mirrors CLOSABLE in backend/core/proposal.ts: C6 runs on a line section or an exchanger shell.
const CLOSABLE_KINDS = ["line", "exchanger"];
const FIELDS: { key: string; label: string; kinds: string[] }[] = [
  { key: "impellerDiameterMm", label: "Impeller diameter (mm)", kinds: ["pump"] },
  { key: "speedRpm", label: "Speed (rpm)", kinds: ["pump"] },
  { key: "shutoffHeadM", label: "Vendor shutoff head (m)", kinds: ["pump"] },
  { key: "suctionPressureMaxBarg", label: "Max suction pressure (barg)", kinds: ["pump"] },
  { key: "densityMaxKgM3", label: "Max density (kg/m3)", kinds: ["pump"] },
  { key: "flowAtRelievingPressureM3h", label: "Vendor flow at relieving pressure, with this change in (m3/h)", kinds: ["pump"] },
  { key: "operatingPressureMaxBarg", label: "Max operating pressure (barg)", kinds: PROTECTED_KINDS },
  { key: "alarmHighBarg", label: "High-pressure alarm, PAH (barg)", kinds: PROTECTED_KINDS },
  { key: "tripHighHighBarg", label: "High-high trip, PAHH (barg)", kinds: PROTECTED_KINDS },
  { key: "designPressureBarg", label: "Design pressure (barg)", kinds: PROTECTED_KINDS },
  { key: "setPressureBarg", label: "Relief valve set pressure (barg)", kinds: ["psv"] },
  { key: "blockedInPressureBarg", label: "Pressure when closed in (barg)", kinds: CLOSABLE_KINDS },
  { key: "maxTemperatureC", label: "Highest liquid temperature (°C)", kinds: CLOSABLE_KINDS },
];

const TYPE_OPTIONS = [
  { name: "type", value: "permanent", label: "Permanent" },
  { name: "type", value: "temporary", label: "Temporary (needs an end date)" },
];

// Mirrors BLOCKABLE_FIELD in backend/core/proposal.ts: the C6 yes/no question for a line or an exchanger shell.
const BLOCKABLE_OPTIONS = [
  { label: "Unchanged", value: "" },
  { label: "Yes: it can now be closed in at both ends", value: "yes" },
  { label: "No: it cannot be closed in", value: "no" },
];

/**
 * Switch the form to another item: keep what applies to every item (type, end
 * date, description) and the fields this kind of equipment has; drop the rest,
 * so a value typed for a pump is never saved on a line.
 */
const forEquipment = (prev: Proposal, tag: string | undefined, equipment: EquipmentOption[]): Proposal => {
  const kind = equipment.find((e) => e.tag === tag)?.kind ?? "";
  const next: Proposal = { ...prev, assetTag: tag };
  for (const f of FIELDS) if (!f.kinds.includes(kind)) delete next[f.key];
  if (!CLOSABLE_KINDS.includes(kind)) delete next["canBeBlockedIn"];
  return next;
};

const ChangeForm = ({
  equipment,
  initial,
  needed = [],
  onSaved,
  onCancel,
}: {
  equipment: EquipmentOption[];
  initial: Proposal;
  /** Fields the last check is waiting for (next.ts neededFields): marked in the form. */
  needed?: string[];
  onSaved: (d: PanelData) => void;
  onCancel?: () => void;
}) => {
  const [p, setP] = useState<Proposal>({ changeType: "permanent", ...initial });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // Text fields are uncontrolled (defaultValue): a controlled UI Kit field round-trips every
  // keystroke through the bridge and can drop characters when typing fast.
  const set = (k: string, v: string | undefined) => setP((prev) => ({ ...prev, [k]: v }));
  const eq = equipment.find((e) => e.tag === p.assetTag);
  const options = equipment.map((e) => ({ label: e.label, value: e.tag }));

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const r = (await invoke("saveChange", { proposal: p })) as PanelData;
      if (r.error) setError(plainError(r.error));
      else onSaved(r);
    } catch (e) {
      setError(`The change could not be saved: ${plainError(e)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.150">
      <Heading size="small">Proposed change</Heading>
      {equipment.length === 0 ? (
        <SectionMessage appearance="warning" title="No equipment to choose from">
          <Text>
            Margin checks a change against the plant's equipment register, and it could not read any equipment. A Jira administrator can import the
            register at Jira settings, Apps, Margin equipment register; until then a change cannot be checked.
          </Text>
        </SectionMessage>
      ) : null}
      <Box>
        <Label labelFor="margin-asset">Equipment</Label>
        <Select
          inputId="margin-asset"
          options={options}
          value={options.find((o) => o.value === p.assetTag) ?? null}
          onChange={(o: { value: string } | null) => setP((prev) => forEquipment(prev, o?.value, equipment))}
          placeholder="Choose the equipment being changed"
        />
        {equipment.length > 0 ? <HelperMessage>{`${equipment.length} items in the equipment register`}</HelperMessage> : null}
      </Box>
      <Box>
        <Label labelFor="margin-type">Type</Label>
        <RadioGroup
          name="margin-type"
          options={TYPE_OPTIONS}
          value={p.changeType ?? "permanent"}
          onChange={(e: { target: { value?: string } }) => set("changeType", e.target.value ?? "")}
        />
      </Box>
      {p.changeType === "temporary" ? (
        <Box>
          <Label labelFor="margin-expiry">Approved until</Label>
          <DatePicker id="margin-expiry" value={p.expiry} onChange={(d: string) => set("expiry", d)} />
        </Box>
      ) : null}
      {FIELDS.filter((f) => f.kinds.includes(eq?.kind ?? "pump")).map((f) => (
        <Box key={f.key}>
          <Label labelFor={`margin-${f.key}`}>{f.label}</Label>
          <Textfield
            id={`margin-${f.key}`}
            defaultValue={p[f.key] ?? ""}
            onChange={(e: { target: { value?: string } }) => set(f.key, e.target.value ?? "")}
            placeholder="unchanged"
          />
          {needed.includes(f.key) && NEEDED_TEXT[f.key] ? <HelperMessage>{NEEDED_TEXT[f.key]}</HelperMessage> : null}
          {eq?.current[f.key] ? (
            <HelperMessage>{(f.key === "shutoffHeadM" && shutoffHeadHelper(eq.current)) || `Design value now: ${eq.current[f.key]}`}</HelperMessage>
          ) : null}
          {(() => {
            const w = magnitudeWarning(f.key, p[f.key], eq?.current[f.key]);
            return w ? <ErrorMessage>{w}</ErrorMessage> : null;
          })()}
        </Box>
      ))}
      {eq && CLOSABLE_KINDS.includes(eq.kind) ? (
        <Box>
          <Label labelFor="margin-canBeBlockedIn">Can be closed in at both ends while full of liquid</Label>
          <Select
            inputId="margin-canBeBlockedIn"
            options={BLOCKABLE_OPTIONS}
            value={BLOCKABLE_OPTIONS.find((o) => o.value === (p["canBeBlockedIn"] ?? "")) ?? BLOCKABLE_OPTIONS[0]}
            onChange={(o: { value: string } | null) => set("canBeBlockedIn", o?.value || undefined)}
          />
          {eq.current["canBeBlockedIn"] ? <HelperMessage>{`Recorded now: ${eq.current["canBeBlockedIn"]}`}</HelperMessage> : null}
        </Box>
      ) : null}
      <Box>
        <Label labelFor="margin-description">Description (optional)</Label>
        <Textfield
          id="margin-description"
          defaultValue={p.description ?? ""}
          onChange={(e: { target: { value?: string } }) => set("description", e.target.value ?? "")}
          placeholder="What is changing and why"
        />
      </Box>
      {error ? (
        <Failure appearance="warning" title="Not saved" reason={error} next="Your entries are still here: correct them and save again." />
      ) : null}
      <Inline>
        <ButtonGroup>
          <LoadingButton appearance="primary" isLoading={saving} isDisabled={equipment.length === 0} onClick={save}>
            Save and check
          </LoadingButton>
          {onCancel ? (
            <Button appearance="subtle" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
        </ButtonGroup>
      </Inline>
      <Text>Leave a field blank to keep its design value. The check runs the moment you save.</Text>
    </Stack>
  );
};

const SURFACES: Record<string, string> = {
  validator: "Workflow transition",
  "close-validator": "Close check",
  "panel-save": "Saved in the panel",
  "panel-recheck": "Re-check",
  // A version of the change saved outside the panel (REST, the seed), recorded the first time the panel opened on it.
  "panel-view": "Checked when the panel first saw this change",
  check_change: "Rovo / MCP check",
  explain_verdict: "Rovo / MCP explain",
  "verdict-comment": "Rovo verdict comment",
  "moc-package": "MOC package",
};

const limitText = (l: LimitLine) =>
  `${l.checkId}: ${l.value.toFixed(2)} ${l.unit} vs ${l.name} ${l.limit.toFixed(2)} ${l.unit}${l.carriedBy ? ` (over, ${l.carriedBy} sized to relieve it)` : l.exceeded ? " (exceeded)" : ""}`;

const BAR_COLOR = {
  danger: "color.background.danger.bold",
  neutral: "color.background.neutral.bold",
  success: "color.background.success.bold",
} as const;
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

/**
 * The gauge bar, drawn from Boxes and design tokens (UI Kit's ProgressBar has no red, so an
 * exceeded limit drew black): a coloured fill, an empty track, and a dark tick at the limit.
 * Within the limit the tick closes the track; over it the track runs to the value and the
 * fill carries on past the tick by the excess. xcss has no absolute position, so the bar is a
 * row of segments either side of the tick.
 */
const GaugeBar = ({ g }: { g: ReturnType<typeof gauge> }) => {
  const color = BAR_COLOR[g.color];
  const segments: { width: number; filled: boolean }[] = [
    { width: Math.min(g.fill, g.limitAt), filled: true },
    { width: Math.max(g.limitAt - g.fill, 0), filled: false },
  ];
  const after: { width: number; filled: boolean }[] = [
    { width: Math.max(g.fill - g.limitAt, 0), filled: true },
    { width: Math.max(1 - Math.max(g.fill, g.limitAt), 0), filled: false },
  ];
  const seg = (s: { width: number; filled: boolean }, key: string) =>
    s.width > 0 ? (
      <Box key={key} backgroundColor={s.filled ? color : "color.background.neutral"} xcss={xcss({ width: pct(s.width), height: "8px" })} />
    ) : null;
  return (
    <Box xcss={xcss({ width: "100%" })}>
      <Inline space="space.0" alignBlock="center">
        {segments.map((s, i) => seg(s, `b${i}`))}
        <Box backgroundColor="color.text" xcss={xcss({ width: "2px", height: "14px" })} />
        {after.map((s, i) => seg(s, `a${i}`))}
      </Inline>
    </Box>
  );
};

/** One limit as a bar: how much of it the change uses, and by how much it is inside or over. */
const LimitGauge = ({ l, check }: { l: LimitLine; check?: { status: Status; estimate: boolean } }) => {
  const g = gauge(l, check);
  return (
    <Stack space="space.050">
      {/* Lozenge first, in a row that wraps: in the narrow context panel a long title moves to the next line instead of squeezing the lozenge to "WITHIN · ESTIM...". */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={g.state.appearance} isBold={g.state.appearance !== "success"}>
          {g.state.text}
        </Lozenge>
        <Text>
          <Strong>{g.title}</Strong>
        </Text>
      </Inline>
      <GaugeBar g={g} />
      <Text>{`${g.reading} · ${g.margin}`}</Text>
    </Stack>
  );
};

const valueText = (v: MathsValue) => `${v.value} ${v.unit}`.trim();

/** The formula, every input with where it came from, the results and the sources: enough to redo the check by hand. */
const MathsDetail = ({ m, version }: { m: Maths; version: string }) => (
  <Stack space="space.100">
    {m.formula ? (
      <Text>
        <Strong>Formula: </Strong>
        <Code>{m.formula}</Code>
      </Text>
    ) : null}
    {m.inputs.length ? (
      <Stack space="space.050">
        <Text>
          <Strong>Inputs</Strong>
        </Text>
        {m.inputs.map((v) => (
          <InputRow key={v.name} v={v} />
        ))}
      </Stack>
    ) : null}
    {m.results.length ? (
      <Stack space="space.050">
        <Text>
          <Strong>Results</Strong>
        </Text>
        {m.results.map((v) => (
          <Inline key={v.name} space="space.100" alignBlock="center" shouldWrap>
            <Code>{v.name}</Code>
            <Text>{valueText(v)}</Text>
          </Inline>
        ))}
      </Stack>
    ) : null}
    {m.citations.length ? (
      <Stack space="space.050">
        <Text>
          <Strong>Rests on</Strong>
        </Text>
        <List type="unordered">
          {m.citations.map((c, i) => (
            <ListItem key={i}>{c}</ListItem>
          ))}
        </List>
      </Stack>
    ) : null}
    {version ? <Text>{`Formula version ${version}. Inputs are as recorded; results to six significant figures.`}</Text> : null}
  </Stack>
);

const CheckMaths = ({ c }: { c: Assessment["checks"][number] }) => {
  const [open, setOpen] = useState(false);
  const m = c.maths;
  const hasDetail = !!m && (m.formula !== "" || m.inputs.length > 0 || m.citations.length > 0);
  return (
    <Box>
      <Inline space="space.100" alignBlock="center">
        <Heading size="xsmall">{checkTitle(c.checkId)}</Heading>
        <StatusLozenge status={c.status} />
        {c.estimate ? <Lozenge>estimate</Lozenge> : null}
      </Inline>
      <List type="ordered">
        {c.arithmetic.map((s, i) => (
          <ListItem key={i}>{s}</ListItem>
        ))}
      </List>
      {c.notes.map((n, i) => (
        <Text key={i}>{n}</Text>
      ))}
      {hasDetail ? (
        <Button appearance="subtle" spacing="compact" onClick={() => setOpen(!open)}>
          {open ? "Hide inputs and sources" : `Inputs and sources${m!.inputs.length ? ` (${m!.inputs.length})` : ""}`}
        </Button>
      ) : null}
      {open && m ? <MathsDetail m={m} version={c.formulaVersion} /> : null}
    </Box>
  );
};

const Arithmetic = ({ a }: { a: Assessment }) => (
  <Stack space="space.150">
    {a.checks.map((c) => (
      <CheckMaths key={c.checkId} c={c} />
    ))}
    <Text>{`Engine ${a.engineVersion} · computed ${utc(a.computedAt)}`}</Text>
  </Stack>
);

/**
 * "Write MOC package": writes the review record for this change to Confluence
 * (or refreshes it: the same page, a new version) and links it from the item.
 */
const MocPackage = ({ known, onWritten }: { known?: PackageRef | null; onWritten: () => void }) => {
  const [writing, setWriting] = useState(false);
  const [result, setResult] = useState<PackageResult | undefined>();
  const write = async () => {
    setWriting(true);
    try {
      const r = (await invoke("writePackage")) as PackageResult;
      setResult(r);
      if (!r.error) onWritten();
    } catch (e) {
      setResult({ error: `The MOC package could not be written: ${plainError(e)}` } as PackageResult);
    } finally {
      setWriting(false);
    }
  };
  const last = result && !result.error ? result : known;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton appearance="default" isLoading={writing} onClick={write}>
          {last ? "Update MOC package" : "Write MOC package"}
        </LoadingButton>
        {last ? (
          <Inline space="space.050" alignBlock="center">
            <Link href={last.url} openNewTab>
              {last.title}
            </Link>
            <Text>{`· ${last.verdict}${last.version ? ` · version ${last.version}` : ""} · written ${utc(last.at)}${last.wroteAs === "app" ? " by the Margin app" : ""}`}</Text>
          </Inline>
        ) : (
          <Text>The review record for sign-off, as a Confluence page.</Text>
        )}
      </Inline>
      {!result && known?.warnings?.length ? (
        <SectionMessage appearance="warning" title="Last write of the MOC package">
          {known.warnings.map((w, i) => (
            <Text key={i}>{w}</Text>
          ))}
        </SectionMessage>
      ) : null}
      {result?.error ? (
        <Failure
          title="The MOC package was not written"
          reason={plainError(result.error)}
          next="The verdict and its history are unaffected. Try again; if Confluence keeps refusing, check that the plant space exists and the app can write to it."
          onRetry={write}
        />
      ) : null}
      {result && !result.error ? (
        <SectionMessage appearance="success" title={result.outcome === "created" ? "MOC package written" : `MOC package updated${result.version ? ` (version ${result.version})` : ""}`}>
          <Text>
            <Link href={result.url} openNewTab>
              {`Open ${result.title}`}
            </Link>
          </Text>
          {result.wroteAs === "app" ? (
            <Text>Confluence did not let your account write in the plant space, so the Margin app wrote the page for you.</Text>
          ) : null}
          {(result.warnings ?? []).map((w, i) => (
            <Text key={i}>{w}</Text>
          ))}
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const Verdict = ({
  data,
  mode,
  onEdit,
  onRecheck,
  rechecking,
  onPackage,
  saved,
}: {
  data: PanelData;
  mode: Mode;
  /** The line after a save: the verdict before and after (next.ts savedNote). */
  saved?: string;
  onEdit: () => void;
  onRecheck: () => void;
  rechecking: boolean;
  onPackage: () => void;
}) => {
  const a = data.assessment!;
  const edit = editAction(a);
  const [showMaths, setShowMaths] = useState(mode === "panel");
  const clock = data.clock ? clockNotice(data.clock, data.proposal?.expiry) : undefined;
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={a.status} />
          <Text>
            <Strong>{sentence(approvalText(a.allowed))}</Strong>
          </Text>
        </Inline>
        <Text>{a.headline}</Text>
      </Stack>
      {data.next ? (
        <Text>
          <Strong>Next: </Strong>
          {data.next}
        </Text>
      ) : null}
      {saved ? (
        <SectionMessage appearance="information">
          <Text>{saved}</Text>
        </SectionMessage>
      ) : null}
      {/* The verdict and what to do come first; the clock flag and the approval notice explain them. */}
      {data.clock && clock ? (
        <SectionMessage appearance={data.clock.stillOverdue ? "error" : "information"} title={clock.title}>
          <Text>{clock.text}</Text>
          <Text>{clock.record}</Text>
        </SectionMessage>
      ) : null}
      {data.notice ? (
        <SectionMessage appearance={data.notice.appearance} title={data.notice.title}>
          <Text>{data.notice.text}</Text>
        </SectionMessage>
      ) : null}
      {data.map ? <PlantMapView map={data.map} compact={mode === "context"} /> : null}
      {a.limits.length > 0 ? (
        <Stack space="space.150">
          {a.limits.map((l) => (
            <LimitGauge key={`${l.checkId}-${l.name}`} l={l} check={a.checks.find((c) => c.checkId === l.checkId)} />
          ))}
          <NumberHelp limits={a.limits} initiallyOpen={mode === "panel"} />
        </Stack>
      ) : null}
      {/* In an Inline so each button keeps its own width (inside the Stack a ButtonGroup stretched "Edit change" across half the
          wide panel); Re-check and Show the maths are default buttons, as subtle ones read as plain text. */}
      <Inline>
        <ButtonGroup>
          <Button appearance={edit.primary ? "primary" : "default"} onClick={onEdit}>
            {edit.label}
          </Button>
          <LoadingButton appearance="default" isLoading={rechecking} onClick={onRecheck}>
            Re-check
          </LoadingButton>
          {mode === "context" ? (
            <Button appearance="default" onClick={() => setShowMaths(!showMaths)}>
              {showMaths ? "Hide the maths" : "Show the maths"}
            </Button>
          ) : null}
        </ButtonGroup>
      </Inline>
      <MocPackage known={data.mocPackage} onWritten={onPackage} />
      {showMaths ? <Arithmetic a={a} /> : null}
    </Stack>
  );
};

const ReplayAnswer = ({ r }: { r: ReplayResult }) => {
  if (r.error) {
    return <Failure appearance="warning" title="Replay could not run" reason={plainError(r.error)} next="The record itself is unchanged. Try Replay again." />;
  }
  const today = r.today!;
  return (
    <SectionMessage
      appearance={r.reproduced ? "success" : "error"}
      title={r.reproduced ? `Replay reproduces it: ${r.recorded}, every check and step` : "Replay does NOT reproduce it"}
    >
      <Stack space="space.050">
        {(r.differences ?? []).map((d, i) => (
          <Text key={i}>{d}</Text>
        ))}
        <Text>Re-run with today's engine on the stored change and plant data, at the recorded time.</Text>
        <Text>
          {`Today (current plant data and date): ${today.status}, ${today.allowed ? "may be approved" : "refused"}${
            r.todayMatches ? ", same as recorded." : `, differs from the recorded ${r.recorded}${r.plantChangedSince ? " (plant data has changed)" : ""}.`
          }`}
        </Text>
      </Stack>
    </SectionMessage>
  );
};

/** Where a run came from: "Workflow transition refused", "Rovo / MCP check", ... */
const runName = (h: { surface: string; allowed: boolean }) =>
  h.surface === "validator" ? `Workflow transition ${h.allowed ? "allowed" : "refused"}` : (SURFACES[h.surface] ?? h.surface);

/** One run. Alone, its hashes sit behind "Arithmetic and record"; inside a group's Details (inRun) they show at once. */
const HistoryEntry = ({ h, inRun = false, split }: { h: HistoryRow; inRun?: boolean; split?: string }) => {
  const [replaying, setReplaying] = useState(false);
  const [maths, setMaths] = useState(false);
  const [result, setResult] = useState<ReplayResult | undefined>();
  const run = async () => {
    setReplaying(true);
    try {
      setResult((await invoke("replay", { id: h.id })) as ReplayResult);
    } catch (e) {
      setResult({ error: plainError(e) });
    } finally {
      setReplaying(false);
    }
  };
  const what = h.surface === "validator" ? runName(h) : `${runName(h)} · ${h.allowed ? "would be allowed" : "would be refused"}`;
  return (
    <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={h.status} />
          <Text>
            <Strong>{what}</Strong>
          </Text>
        </Inline>
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <Text>{`${utc(h.at)} · by`}</Text>
          {h.accountId ? <User accountId={h.accountId} /> : <Text>the app (no user given)</Text>}
        </Inline>
        <Text>{`Change: ${h.change}`}</Text>
        {h.limits.map((l) => (
          <Text key={`${l.checkId}-${l.name}`}>{limitText(l)}</Text>
        ))}
        {split ? <Text>{split}</Text> : null}
        {inRun || maths ? <Text>{`Input #${h.changeHash} · plant data #${h.plantHash} · engine ${h.engineVersion || "-"} · formulas ${h.formulas}`}</Text> : null}
        <ButtonGroup>
          <LoadingButton appearance="subtle" spacing="compact" isLoading={replaying} onClick={run}>
            Replay
          </LoadingButton>
          <Button appearance="subtle" spacing="compact" onClick={() => setMaths(!maths)}>
            {maths ? "Hide arithmetic and record" : "Arithmetic and record"}
          </Button>
        </ButtonGroup>
        {maths
          ? h.checks.map((c) => (
              <Box key={c.checkId}>
                <Inline space="space.100" alignBlock="center">
                  <Text>
                    <Strong>{checkTitle(c.checkId)}</Strong>
                  </Text>
                  <StatusLozenge status={c.status} />
                  {c.estimate ? <Lozenge>estimate</Lozenge> : null}
                </Inline>
                <List type="ordered">
                  {c.arithmetic.map((line, i) => (
                    <ListItem key={i}>{line}</ListItem>
                  ))}
                </List>
              </Box>
            ))
          : null}
        {result ? <ReplayAnswer r={result} /> : null}
      </Stack>
    </Box>
  );
};

/**
 * A run of identical verdicts as one entry: the result, how many times, when, by how many
 * people and from where. "Details" lists every run in it, each with its hashes, engine and
 * formula versions and Replay, so the auditor still reaches every record.
 */
const HistoryRun = ({ g, split }: { g: HistoryGroup<HistoryRow>; split?: string }) => {
  const [open, setOpen] = useState(false);
  const h = g.rows[0]!;
  return (
    <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={h.status} />
          <Text>
            <Strong>{`× ${g.rows.length} · ${h.allowed ? "may be approved" : "approval refused"} each time`}</Strong>
          </Text>
        </Inline>
        <Text>{`${groupSpan(g)} · ${groupBy(g)}`}</Text>
        <Text>{`Change: ${h.change}`}</Text>
        {h.limits.map((l) => (
          <Text key={`${l.checkId}-${l.name}`}>{limitText(l)}</Text>
        ))}
        <Text>{`From: ${groupSurfaces(g, runName)
          .map(([name, n]) => `${name} (${n})`)
          .join(", ")}`}</Text>
        {split ? <Text>{split}</Text> : null}
        <Inline>
          <Button appearance="subtle" spacing="compact" onClick={() => setOpen(!open)}>
            {open ? "Hide details" : `Details: each of the ${g.rows.length} runs, with hashes and Replay`}
          </Button>
        </Inline>
        {open ? (
          <Stack space="space.050">
            {g.rows.map((r) => (
              <HistoryEntry key={r.id} h={r} inRun />
            ))}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
};

const History = ({ rows, mode }: { rows: HistoryRow[]; mode: Mode }) => {
  const [all, setAll] = useState(false);
  const limit = mode === "context" ? 3 : 10;
  const groups = groupRuns(rows);
  const shown = all ? groups : groups.slice(0, limit);
  return (
    <Stack space="space.100">
      <Heading size="small">{`Verdict history (${rows.length})`}</Heading>
      <Text>
        The audit trail: every check of this item, newest first, with who ran it, the change, the plant data and the engine it used. Checks in a row with
        the same result on the same data are grouped; Details lists each one. Replay re-runs a record to prove it.
      </Text>
      {rows.length === 0 ? (
        <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
          <Text>
            No check recorded yet. The first save, re-check or workflow transition on this item starts the trail.
          </Text>
        </Box>
      ) : null}
      {shown.map((g, i) => {
        const split = splitReason(g.rows[g.rows.length - 1]!, groups[i + 1]?.rows[0]);
        return g.rows.length === 1 ? (
          <HistoryEntry key={g.rows[0]!.id} h={g.rows[0]!} split={split} />
        ) : (
          <HistoryRun key={g.rows[0]!.id} g={g} split={split} />
        );
      })}
      {groups.length > limit ? (
        <Inline>
          <Button appearance="subtle" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${groups.length} entries`}
          </Button>
        </Inline>
      ) : null}
    </Stack>
  );
};

interface GraphItem {
  key: string;
  summary: string;
  type: string;
  status: string;
  url: string;
  date?: string;
  why: ("linked" | "names-tag")[];
}

interface GraphPage {
  title: string;
  url: string;
  kind: "confluence-page" | "remote-link";
  relationship?: string;
  updated?: string;
}

interface GraphHistory {
  tag?: string;
  incidents?: GraphItem[];
  changes?: GraphItem[];
  pages?: GraphPage[];
  failed?: { query: string; message: string }[];
  truncated?: boolean;
  error?: string;
}

const WHY: Record<GraphItem["why"][number], string> = { linked: "linked to this item", "names-tag": "names the equipment" };

const GraphRow = ({ i }: { i: GraphItem }) => (
  <ListItem>
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <Link href={i.url} openNewTab>
        {i.key}
      </Link>
      <Text>{`${i.summary} · ${[i.date, i.status].filter(Boolean).join(" · ")} · ${i.why.map((w) => WHY[w]).join(", ")}`}</Text>
    </Inline>
  </ListItem>
);

/**
 * The equipment's history as the Teamwork Graph has it: incidents and other
 * changes linked to this item or naming its equipment, and the pages (such as
 * the datasheet) linked to it. Read as the viewing user, after the verdict.
 */
const EquipmentHistory = ({ tag }: { tag?: string }) => {
  const [h, setH] = useState<GraphHistory | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setH(null);
    invoke("equipmentHistory", { tag }).then(
      (r) => setH(r as GraphHistory),
      (e: unknown) => setH({ error: plainError(e) }),
    );
  }, [tag, attempt]);
  const title = `Equipment history${tag ? ` · ${tag}` : ""}`;
  if (!h) {
    return (
      <Stack space="space.100">
        <Heading size="small">{title}</Heading>
        <Loading text="Reading the equipment history from the Teamwork Graph..." />
      </Stack>
    );
  }
  if (h.error) {
    return (
      <Stack space="space.100">
        <Heading size="small">{title}</Heading>
        <Failure
          appearance="warning"
          title="The equipment history could not be read"
          reason={plainError(h.error)}
          next="The verdict above does not depend on it."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </Stack>
    );
  }
  const incidents = h.incidents ?? [];
  const changes = h.changes ?? [];
  const pages = h.pages ?? [];
  const failed = h.failed ?? [];
  const empty = incidents.length + changes.length + pages.length === 0;
  return (
    <Stack space="space.100">
      <Heading size="small">{title}</Heading>
      <Text>{`From the Teamwork Graph: what is linked to this item${tag ? `, and other work items that name ${tag}` : ""}. Only what you can see is shown.`}</Text>
      {failed.length > 0 ? (
        <SectionMessage appearance="warning" title={empty ? "The equipment history could not be read" : "Part of the equipment history could not be read"}>
          {failed.map((f) => (
            <Text key={f.query}>{`${f.query}: ${plainError(f.message)}`}</Text>
          ))}
        </SectionMessage>
      ) : null}
      {empty && failed.length === 0 ? (
        <Box padding="space.100" backgroundColor="color.background.neutral.subtle">
          <Text>{`Nothing recorded yet${tag ? ` for ${tag}` : ""}: no linked work items, incidents or pages. Link an incident or a datasheet to this item and it appears here.`}</Text>
        </Box>
      ) : null}
      {incidents.length > 0 ? (
        <Stack space="space.050">
          <Text>
            <Strong>{`Incidents (${incidents.length})`}</Strong>
          </Text>
          <List type="unordered">
            {incidents.map((i) => (
              <GraphRow key={i.key} i={i} />
            ))}
          </List>
        </Stack>
      ) : null}
      {changes.length > 0 ? (
        <Stack space="space.050">
          <Text>
            <Strong>{`Other changes and work items (${changes.length})`}</Strong>
          </Text>
          <List type="unordered">
            {changes.map((i) => (
              <GraphRow key={i.key} i={i} />
            ))}
          </List>
        </Stack>
      ) : null}
      {pages.length > 0 ? (
        <Stack space="space.050">
          <Text>
            <Strong>{`Pages and documents (${pages.length})`}</Strong>
          </Text>
          <List type="unordered">
            {pages.map((p) => (
              <ListItem key={p.url}>
                <Inline space="space.050" alignBlock="center" shouldWrap>
                  <Link href={p.url} openNewTab>
                    {p.title}
                  </Link>
                  <Text>{[p.kind === "confluence-page" ? "Confluence page" : "link", p.relationship, p.updated && `updated ${p.updated}`].filter(Boolean).join(" · ")}</Text>
                </Inline>
              </ListItem>
            ))}
          </List>
        </Stack>
      ) : null}
      {h.truncated ? <Text>The graph had more than was read; showing the first results.</Text> : null}
    </Stack>
  );
};

type Mode = "panel" | "context";

/**
 * Whether this work item records an incident (next.ts isIncidentItem), read only when it has no
 * change. Unknown or unreadable counts as not an incident, so the panel still offers a change.
 */
const useIncident = (ask: boolean): boolean => {
  const [incident, setIncident] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    (async () => {
      const ctx = (await view.getContext()) as { extension?: { issue?: { key?: string } } };
      const key = ctx.extension?.issue?.key;
      if (!key) return;
      const r = await requestJira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,issuetype`);
      if (!r.ok) return;
      const j = (await r.json()) as { fields?: { summary?: string; issuetype?: { name?: string } } };
      if (live) setIncident(isIncidentItem({ type: j.fields?.issuetype?.name, summary: j.fields?.summary }));
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ask]);
  return incident;
};

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const Margin = ({ mode }: { mode: Mode }) => {
  const [data, setData] = useState<PanelData | null>(null);
  const [editing, setEditing] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [saved, setSaved] = useState<string | undefined>();
  const incident = useIncident(!!data && !data.error && !data.assessment);

  const load = () =>
    invoke("getPanel").then(
      (r) => setData(r as PanelData),
      (e: unknown) => setData({ error: `The check could not run: ${plainError(e)}` }),
    );
  useEffect(() => {
    load();
    // A transition (or another edit) on the work item: show the new verdict and history entry.
    const sub = events.on("JIRA_ISSUE_CHANGED", () => {
      load();
    });
    return () => {
      sub.then((s) => s.unsubscribe());
    };
  }, []);

  if (!data) return <Loading text="Running the design-limit checks..." />;
  if (data.error) {
    return (
      <Failure
        title="Margin could not check this work item"
        reason={plainError(data.error)}
        next="Nothing was recorded and no approval was changed. Try again; if it keeps failing, a Jira administrator can find the full error in the app's logs."
        onRetry={() => {
          setData(null);
          load();
        }}
      />
    );
  }
  const equipment = data.equipment ?? [];
  const onSaved = (d: PanelData) => {
    if (d.assessment) setSaved(savedNote(data.assessment, d.assessment));
    setData({ ...data, ...d });
    setEditing(false);
  };
  const onRecheck = async () => {
    setSaved(undefined);
    setRechecking(true);
    try {
      const r = (await invoke("recheck")) as PanelData;
      setData(r.error ? { ...data, warnings: [plainError(r.error)] } : { ...data, ...r });
    } catch (e) {
      setData({ ...data, warnings: [`The re-check could not run: ${plainError(e)}. The verdict shown is the last one computed.`] });
    } finally {
      setRechecking(false);
    }
  };
  const warnings = (data.warnings ?? []).map((w, i) => (
    <SectionMessage key={i} appearance="warning">
      <Text>{plainError(w)}</Text>
    </SectionMessage>
  ));
  const history = <History rows={data.history ?? []} mode={mode} />;

  if (editing) {
    return (
      <ChangeForm
        equipment={equipment}
        initial={data.proposal ?? {}}
        needed={neededFields(data.assessment)}
        onSaved={onSaved}
        onCancel={() => setEditing(false)}
      />
    );
  }
  if (!data.assessment) {
    return (
      <Stack space="space.200">
        {incident ? (
          <EmptyState
            header="An incident, not a change"
            description="This work item records an incident. Margin checks plant changes, so there is nothing to check here; the incident shows in the equipment history of every change to the equipment it names. Propose the change that answers it on its own work item."
            secondaryAction={
              <Button appearance="subtle" onClick={() => setEditing(true)}>
                Record a change here anyway
              </Button>
            }
          />
        ) : (
          <EmptyState
            header="No plant change recorded"
            description={`Describe the change on this work item. Margin checks it against the design limits of the equipment it affects, from ${
              equipment.length ? `the ${equipment.length}-item equipment register` : "the equipment register"
            }, before anyone can approve it.`}
            primaryAction={
              <Button appearance="primary" onClick={() => setEditing(true)}>
                Propose a change
              </Button>
            }
          />
        )}
        {warnings}
        {history}
        <EquipmentHistory />
      </Stack>
    );
  }
  return (
    <Stack space="space.300">
      <Verdict
        data={data}
        mode={mode}
        saved={saved}
        onEdit={() => {
          setSaved(undefined);
          setEditing(true);
        }}
        onRecheck={onRecheck}
        rechecking={rechecking}
        onPackage={load}
      />
      {warnings}
      <EquipmentHistory tag={data.proposal?.assetTag} />
      {history}
    </Stack>
  );
};
