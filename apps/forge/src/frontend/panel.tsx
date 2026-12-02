/**
 * Issue panel: the engine's verdict for the change on this work item.
 * Minimal by design: verdict, value vs limit, and the arithmetic trace.
 * (The gauge and the "show the maths" drawer build on this.)
 */

import React, { useEffect, useState } from "react";
import ForgeReconciler, { Box, Heading, Inline, List, ListItem, Lozenge, SectionMessage, Spinner, Stack, Text } from "@forge/react";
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

const APPEARANCE: Record<Status, "success" | "removed" | "moved" | "inprogress"> = {
  PASS: "success",
  BLOCK: "removed",
  NEEDS_DATA: "moved",
  NEEDS_MOC: "inprogress",
};

const App = () => {
  const [state, setState] = useState<{ assessment?: Assessment; error?: string } | null>(null);
  useEffect(() => {
    invoke("getAssessment").then(
      (r) => setState(r as { assessment?: Assessment; error?: string }),
      (e: unknown) => setState({ error: String(e) }),
    );
  }, []);

  if (!state) return <Spinner label="Running the checks" />;
  if (state.error || !state.assessment) {
    return <SectionMessage appearance="warning"><Text>{state.error ?? "No result."}</Text></SectionMessage>;
  }
  const a = state.assessment;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={APPEARANCE[a.status]} isBold>{a.status}</Lozenge>
        <Text>{a.allowed ? "Approval may proceed" : "Approval is refused"}</Text>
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
            <Heading size="xsmall">{c.checkId}</Heading>
            <Lozenge appearance={APPEARANCE[c.status]}>{c.status}</Lozenge>
            {c.estimate ? <Lozenge>estimate</Lozenge> : null}
          </Inline>
          <List type="ordered">
            {c.arithmetic.map((s, i) => <ListItem key={i}>{s}</ListItem>)}
          </List>
          {c.notes.map((n, i) => <Text key={i}>{n}</Text>)}
        </Box>
      ))}
      <Text>{`Engine ${a.engineVersion} · computed ${a.computedAt}`}</Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
