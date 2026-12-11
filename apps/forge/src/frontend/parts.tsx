/**
 * The UI pieces every Margin surface draws the same way: the status lozenge,
 * the status key, the loading line, the failure box and the help for the
 * numbers. The words and colours come from look.ts.
 */
import React, { useState } from "react";
import { Button, Code, Inline, Lozenge, SectionMessage, Spinner, Stack, Strong, Text } from "@forge/react";
import { SOURCE_LOOK, STATUS, STATUS_ORDER, helpFor, type Source, type Status } from "./look";

export const StatusLozenge = ({ status }: { status: Status }) => (
  <Lozenge appearance={STATUS[status].appearance} isBold={STATUS[status].isBold}>
    {STATUS[status].label}
  </Lozenge>
);

/**
 * The four statuses, worst first, each with what it means; with counts it is
 * also a summary row ("BLOCK 3 · NEEDS_DATA 1 ...").
 */
export const StatusKey = ({ counts }: { counts?: Partial<Record<Status, number>> }) => (
  <Inline space="space.200" rowSpace="space.100" alignBlock="center" shouldWrap>
    {STATUS_ORDER.map((s) => (
      <Inline key={s} space="space.050" alignBlock="center">
        <StatusLozenge status={s} />
        <Text>{counts ? `${counts[s] ?? 0} · ${STATUS[s].meaning}` : STATUS[s].meaning}</Text>
      </Inline>
    ))}
  </Inline>
);

/** A spinner that says what it is waiting for. */
export const Loading = ({ text }: { text: string }) => (
  <Inline space="space.100" alignBlock="center">
    <Spinner label={text} />
    <Text>{text}</Text>
  </Inline>
);

/** What failed, why in plain words, what to do next, and a retry where one helps. */
export const Failure = ({
  title,
  reason,
  next,
  onRetry,
  appearance = "error",
}: {
  title: string;
  reason: string;
  next?: string;
  onRetry?: () => void;
  appearance?: "error" | "warning";
}) => (
  <SectionMessage appearance={appearance} title={title}>
    <Stack space="space.100">
      <Text>{reason}</Text>
      {next ? <Text>{next}</Text> : null}
      {onRetry ? (
        <Inline>
          <Button onClick={onRetry}>Try again</Button>
        </Inline>
      ) : null}
    </Stack>
  </SectionMessage>
);

/** "What do these numbers mean?": one line each for the terms the gauges use, folded by default in the narrow view. */
export const NumberHelp = ({
  limits,
  initiallyOpen,
}: {
  limits: { checkId: string; name: string; unit: string }[];
  initiallyOpen: boolean;
}) => {
  const [open, setOpen] = useState(initiallyOpen);
  const lines = helpFor(limits);
  if (lines.length === 0) return null;
  return (
    <Stack space="space.050">
      <Inline>
        <Button appearance="subtle" spacing="compact" onClick={() => setOpen(!open)}>
          {open ? "Hide the help on these numbers" : "What do these numbers mean?"}
        </Button>
      </Inline>
      {open
        ? lines.map((l) => (
            <Text key={l.term}>
              <Strong>{`${l.term}: `}</Strong>
              {l.text}
            </Text>
          ))
        : null}
    </Stack>
  );
};

/**
 * One input or result as "show the maths" lists it: the register's name, the value as recorded,
 * where it came from and the reference. The plant map's node detail uses the same row, so a node
 * shows exactly what the maths view shows.
 */
export const InputRow = ({ v }: { v: { name: string; value: string; unit: string; source?: Source; ref?: string } }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <Code>{v.name}</Code>
    <Text>{`${v.value} ${v.unit}`.trim()}</Text>
    {v.source ? <Lozenge appearance={SOURCE_LOOK[v.source].appearance}>{SOURCE_LOOK[v.source].text}</Lozenge> : null}
    {v.ref ? <Text>{v.ref}</Text> : null}
  </Inline>
);
