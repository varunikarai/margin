/**
 * Issue panel: propose a plant change on this work item and see the engine's
 * verdict, the value against the limit and the arithmetic. Any change can be
 * entered here; nothing about the demo items is special.
 */

import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DatePicker,
  EmptyState,
  Heading,
  HelperMessage,
  Inline,
  Label,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  RadioGroup,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from "@forge/react";
import { invoke } from "@forge/bridge";

type Status = "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA";

interface Assessment {
  status: Status;
  allowed: boolean;
  headline: string;
  limits: { checkId: string; name: string; value: number; limit: number; unit: string; exceeded: boolean }[];
  checks: { checkId: string; status: Status; arithmetic: string[]; notes: string[]; estimate: boolean; formulaVersion: string }[];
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

interface PanelData {
  equipment?: EquipmentOption[];
  proposal?: Proposal | null;
  assessment?: Assessment | null;
  error?: string;
}

const APPEARANCE: Record<Status, "success" | "removed" | "moved" | "inprogress"> = {
  PASS: "success",
  BLOCK: "removed",
  NEEDS_DATA: "moved",
  NEEDS_MOC: "inprogress",
};

const CHECK_NAMES: Record<string, string> = {
  C1: "Replacement in kind",
  C2: "Pump shutoff pressure",
  C4: "Temporary-change clock",
  C5: "Relief basis",
  INPUT: "Input",
};

const FIELDS: { key: string; label: string }[] = [
  { key: "impellerDiameterMm", label: "Impeller diameter (mm)" },
  { key: "speedRpm", label: "Speed (rpm)" },
  { key: "shutoffHeadM", label: "Vendor shutoff head (m)" },
  { key: "suctionPressureMaxBarg", label: "Max suction pressure (barg)" },
  { key: "densityMaxKgM3", label: "Max density (kg/m3)" },
];

const TYPE_OPTIONS = [
  { name: "type", value: "permanent", label: "Permanent" },
  { name: "type", value: "temporary", label: "Temporary (needs an end date)" },
];

const Verdict = ({ a, onEdit }: { a: Assessment; onEdit: () => void }) => (
  <Stack space="space.200">
    <Inline space="space.100" alignBlock="center" spread="space-between">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={APPEARANCE[a.status]} isBold>
          {a.status}
        </Lozenge>
        <Text>{a.allowed ? "Approval may proceed" : "Approval is refused"}</Text>
      </Inline>
      <Button appearance="subtle" onClick={onEdit}>
        Edit change
      </Button>
    </Inline>
    <Text>{a.headline}</Text>
    {a.limits.map((l) => (
      <Text key={`${l.checkId}-${l.name}`}>
        {`${l.checkId}: ${l.value.toFixed(2)} ${l.unit} vs ${l.name} ${l.limit.toFixed(2)} ${l.unit}${l.exceeded ? " (exceeded)" : ""}`}
      </Text>
    ))}
    {a.checks.map((c) => (
      <Box key={c.checkId}>
        <Inline space="space.100" alignBlock="center">
          <Heading size="xsmall">{`${c.checkId} · ${CHECK_NAMES[c.checkId] ?? c.checkId}`}</Heading>
          <Lozenge appearance={APPEARANCE[c.status]}>{c.status}</Lozenge>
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
      </Box>
    ))}
    <Text>{`Engine ${a.engineVersion} · computed ${a.computedAt}`}</Text>
  </Stack>
);

const ChangeForm = ({
  equipment,
  initial,
  onSaved,
  onCancel,
}: {
  equipment: EquipmentOption[];
  initial: Proposal;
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
      if (r.error) setError(r.error);
      else onSaved(r);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.150">
      <Heading size="small">Proposed change</Heading>
      <Box>
        <Label labelFor="margin-asset">Equipment</Label>
        <Select
          inputId="margin-asset"
          options={options}
          value={options.find((o) => o.value === p.assetTag) ?? null}
          onChange={(o: { value: string } | null) => set("assetTag", o?.value)}
          placeholder="Choose the equipment being changed"
        />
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
      {FIELDS.map((f) => (
        <Box key={f.key}>
          <Label labelFor={`margin-${f.key}`}>{f.label}</Label>
          <Textfield
            id={`margin-${f.key}`}
            defaultValue={p[f.key] ?? ""}
            onChange={(e: { target: { value?: string } }) => set(f.key, e.target.value ?? "")}
            placeholder="unchanged"
          />
          {eq?.current[f.key] ? <HelperMessage>{`Design value now: ${eq.current[f.key]}`}</HelperMessage> : null}
        </Box>
      ))}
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
        <SectionMessage appearance="warning">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      <ButtonGroup>
        <LoadingButton appearance="primary" isLoading={saving} onClick={save}>
          Save and check
        </LoadingButton>
        {onCancel ? (
          <Button appearance="subtle" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </ButtonGroup>
      <Text>Leave a field blank to keep its design value. The check runs the moment you save.</Text>
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState<PanelData | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    invoke("getPanel").then(
      (r) => setData(r as PanelData),
      (e: unknown) => setData({ error: String(e) }),
    );
  }, []);

  if (!data) return <Spinner label="Running the checks" />;
  if (data.error) {
    return (
      <SectionMessage appearance="warning">
        <Text>{data.error}</Text>
      </SectionMessage>
    );
  }
  const equipment = data.equipment ?? [];
  const onSaved = (d: PanelData) => {
    setData({ ...data, ...d });
    setEditing(false);
  };

  if (!data.assessment && !editing) {
    return (
      <EmptyState
        header="No plant change recorded"
        description="Describe the change on this work item. Margin checks it against the design limits of the equipment it affects before anyone can approve it."
        primaryAction={
          <Button appearance="primary" onClick={() => setEditing(true)}>
            Propose a change
          </Button>
        }
      />
    );
  }
  if (editing) {
    return (
      <ChangeForm
        equipment={equipment}
        initial={data.proposal ?? {}}
        onSaved={onSaved}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return <Verdict a={data.assessment!} onEdit={() => setEditing(true)} />;
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
