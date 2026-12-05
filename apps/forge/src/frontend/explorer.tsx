/**
 * Jira global page: the Plant Explorer. Every work item in the MOC project
 * with its equipment, change type, the verdict computed now and its approval
 * state, filtered to open, refused or overdue temporary changes. Reads only.
 */
import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";

type Status = "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA";
type Filter = "all" | "open" | "refused" | "overdue";
type Approval = "approved" | "edited" | "not-approved" | "unknown";

interface Row {
  key: string;
  summary: string;
  url: string;
  status: string;
  open: boolean;
  tag: string | null;
  changeType: "permanent" | "temporary" | null;
  expiry: string | null;
  verdict: { status: Status; allowed: boolean; headline: string } | null;
  approval: Approval;
  approvedAt?: string;
  refused: boolean;
  overdue: boolean;
  clock?: string;
  flagged?: { at: string; line: string };
}

interface Page {
  project: string;
  rows: Row[];
  counts: Record<Filter, number>;
  warnings: string[];
  computedAt: string;
  clock: { at: string; checked: number; overdue: number } | null;
}

const FILTER_LABEL: Record<Filter, string> = {
  all: "All",
  open: "Open",
  refused: "Approval refused",
  overdue: "Overdue temporary",
};

const APPEARANCE: Record<Status, "success" | "inprogress" | "moved" | "removed"> = {
  PASS: "success",
  NEEDS_MOC: "inprogress",
  NEEDS_DATA: "moved",
  BLOCK: "removed",
};

const APPROVAL: Record<Approval, { text: string; appearance: "success" | "removed" | "default" | "moved" }> = {
  approved: { text: "Approved", appearance: "success" },
  edited: { text: "Edited after approval", appearance: "removed" },
  "not-approved": { text: "Not approved", appearance: "default" },
  unknown: { text: "History unreadable", appearance: "moved" },
};

const EMPTY: Record<Filter, string> = {
  all: "Nothing to show.",
  open: "No work item is open.",
  refused: "No recorded change is refused approval now.",
  overdue: "No open temporary change is past its approved end.",
};

const matches = (r: Row, f: Filter) => (f === "all" ? true : f === "open" ? r.open : f === "refused" ? r.refused : r.overdue);

const HEAD = {
  cells: [
    { key: "item", content: "Work item" },
    { key: "tag", content: "Equipment" },
    { key: "type", content: "Change type" },
    { key: "verdict", content: "Verdict now" },
    { key: "approval", content: "Approval" },
    { key: "status", content: "Jira status" },
  ],
};

function cells(r: Row, site: string) {
  const type =
    r.changeType === "temporary" ? (
      <Stack space="space.050">
        <Text>{`Temporary, until ${r.expiry ?? "no end date"}`}</Text>
        {r.overdue ? (
          <Lozenge appearance="removed" isBold>
            Overdue
          </Lozenge>
        ) : null}
        {r.flagged ? <Text>{`Flagged by the daily C4 clock ${r.flagged.at.slice(0, 10)}`}</Text> : null}
      </Stack>
    ) : (
      <Text>{r.changeType === "permanent" ? "Permanent" : r.verdict ? "Not readable" : "No change recorded"}</Text>
    );
  return [
    {
      key: "item",
      content: (
        <Stack space="space.025">
          <Link href={`${site}${r.url}`}>{r.key}</Link>
          <Text>{r.summary}</Text>
        </Stack>
      ),
    },
    { key: "tag", content: <Text>{r.tag ?? "-"}</Text> },
    { key: "type", content: type },
    {
      key: "verdict",
      content: r.verdict ? (
        <Stack space="space.025">
          <Lozenge appearance={APPEARANCE[r.verdict.status]} isBold={r.verdict.status === "BLOCK"}>
            {r.verdict.status}
          </Lozenge>
          <Text>{r.verdict.allowed ? "may be approved" : "approval refused"}</Text>
        </Stack>
      ) : (
        <Text>-</Text>
      ),
    },
    {
      key: "approval",
      content: r.verdict ? (
        <Stack space="space.025">
          <Lozenge appearance={APPROVAL[r.approval].appearance}>{APPROVAL[r.approval].text}</Lozenge>
          {r.approvedAt ? <Text>{`${r.approvedAt.slice(0, 10)} ${r.approvedAt.slice(11, 16)} UTC`}</Text> : null}
        </Stack>
      ) : (
        <Text>-</Text>
      ),
    },
    { key: "status", content: <Text>{r.status}</Text> },
  ];
}

const Explorer = () => {
  const context = useProductContext();
  const site = (context as { siteUrl?: string } | undefined)?.siteUrl ?? "";
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");

  const load = () => {
    setLoading(true);
    setError(null);
    invoke("getExplorer")
      .then((res) => {
        const r = res as Page | { error: string };
        if ("error" in r) setError(r.error);
        else setPage(r);
      })
      .catch((e: unknown) => setError(`The plant explorer could not load: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  if (loading && !page) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner label="Loading the MOC project" />
        <Text>Checking every change in the MOC project...</Text>
      </Inline>
    );
  }
  if (error && !page) {
    return (
      <SectionMessage appearance="error" title="The plant explorer could not load">
        <Text>{error}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  if (!page) return null;

  const shown = page.rows.filter((r) => matches(r, filter));
  return (
    <Stack space="space.200">
      <Heading size="large">{`Plant explorer: ${page.project}`}</Heading>
      <Text>{`Every work item in ${page.project}. Verdicts are computed now against the plant data on record, ${page.computedAt.slice(0, 16).replace("T", " ")} UTC; opening this page records nothing.`}</Text>
      <Text>
        {page.clock
          ? `Daily C4 clock: last run ${page.clock.at.slice(0, 16).replace("T", " ")} UTC, ${page.clock.checked} open temporary change${page.clock.checked === 1 ? "" : "s"} checked, ${page.clock.overdue} overdue.`
          : "Daily C4 clock: no run yet. It runs once a day after the app is deployed."}
      </Text>
      {error ? (
        <SectionMessage appearance="error" title="Refresh failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {page.warnings.map((w) => (
        <SectionMessage key={w} appearance="warning">
          <Text>{w}</Text>
        </SectionMessage>
      ))}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <ButtonGroup label="Filter">
          {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
            <Button key={f} appearance={f === filter ? "primary" : "default"} onClick={() => setFilter(f)}>
              {`${FILTER_LABEL[f]} (${page.counts[f]})`}
            </Button>
          ))}
        </ButtonGroup>
        <Button appearance="subtle" onClick={load} isDisabled={loading}>
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      </Inline>
      {page.rows.length === 0 ? (
        <EmptyState header={`No work items in ${page.project}`} description="Changes filed in the MOC project appear here with their verdict." />
      ) : (
        <DynamicTable
          head={HEAD}
          rows={shown.map((r) => ({ key: r.key, cells: cells(r, site) }))}
          rowsPerPage={25}
          isLoading={loading}
          emptyView={<Text>{EMPTY[filter]}</Text>}
        />
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Explorer />
  </React.StrictMode>,
);
