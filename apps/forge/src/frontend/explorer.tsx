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
  Stack,
  Text,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { approvalText, plainError, tally, utc, type Status } from "./look";
import { Failure, Loading, StatusKey, StatusLozenge } from "./parts";

type Filter = "all" | "open" | "refused" | "overdue";
type Approval = "approved" | "edited" | "plant-changed" | "not-approved" | "unknown";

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
  movedBack?: boolean;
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

const APPROVAL: Record<Approval, { text: string; appearance: "success" | "removed" | "default" | "moved" }> = {
  approved: { text: "Approved", appearance: "success" },
  edited: { text: "Edited after approval", appearance: "removed" },
  "plant-changed": { text: "Approved on older plant data", appearance: "moved" },
  "not-approved": { text: "Not approved", appearance: "default" },
  unknown: { text: "History unreadable", appearance: "moved" },
};

const EMPTY: Record<Filter, { header: string; description: string }> = {
  all: { header: "Nothing to show", description: "No work item matches." },
  open: { header: "No open work items", description: "Every work item in the project is closed. Choose All to see them." },
  refused: {
    header: "No change is refused approval",
    description: "Every recorded change checks as PASS or NEEDS_MOC against the plant data on record now.",
  },
  overdue: {
    header: "Nothing overdue",
    description: "No open temporary change is past its approved end. The daily C4 clock checks again every day.",
  },
};

const matches = (r: Row, f: Filter) => (f === "all" ? true : f === "open" ? r.open : f === "refused" ? r.refused : r.overdue);

const BARE_HEAD = {
  cells: [
    { key: "item", content: "Work item" },
    { key: "status", content: "Jira status" },
  ],
};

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
        {r.flagged ? <Text>{`The daily check flagged it on ${utc(r.flagged.at)}.`}</Text> : null}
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
          <StatusLozenge status={r.verdict.status} />
          <Text>{approvalText(r.verdict.allowed)}</Text>
        </Stack>
      ) : (
        <Text>-</Text>
      ),
    },
    {
      key: "approval",
      content: r.verdict ? (
        <Stack space="space.025">
          <Lozenge appearance={r.movedBack ? "default" : APPROVAL[r.approval].appearance}>{APPROVAL[r.approval].text}</Lozenge>
          {r.approvedAt ? <Text>{r.movedBack ? `${utc(r.approvedAt)}, since moved back to ${r.status}` : utc(r.approvedAt)}</Text> : null}
        </Stack>
      ) : (
        <Text>-</Text>
      ),
    },
    { key: "status", content: <Text>{r.status}</Text> },
  ];
}

/** A work item with no change recorded: only its link, summary and Jira status. */
function bareCells(r: Row, site: string) {
  return cells(r, site).filter((c) => c.key === "item" || c.key === "status");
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
      .catch((e: unknown) => setError(plainError(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  if (loading && !page) {
    return (
      <Stack space="space.200">
        <Loading text="Checking every change in the MOC project..." />
      </Stack>
    );
  }
  if (!page) {
    return (
      <Stack space="space.200">
        <Failure
          title="The plant explorer could not load"
          reason={error ?? "No reason was given."}
          next="This page only reads, so nothing was changed. Try again; if it keeps failing, check that the MOC project exists and that you can browse it."
          onRetry={load}
        />
      </Stack>
    );
  }

  // Rows come sorted from the backend: changes worst verdict first, then items with no change.
  const shown = page.rows.filter((r) => matches(r, filter));
  const changed = shown.filter((r) => r.verdict);
  const bare = shown.filter((r) => !r.verdict);
  const checked = page.rows.filter((r) => r.verdict).length;
  const counts = Object.fromEntries(tally(page.rows.map((r) => r.verdict?.status)).map((t) => [t.status, t.count]));
  return (
    <Stack space="space.200">
      <Text>{`Every work item in ${page.project}. Verdicts are computed now against the plant data on record, ${utc(page.computedAt)}; opening this page records nothing.`}</Text>
      <Text>
        {page.clock
          ? `Daily C4 clock: last run ${utc(page.clock.at)}, ${page.clock.checked} open temporary change${page.clock.checked === 1 ? "" : "s"} checked, ${page.clock.overdue} overdue.`
          : "Daily C4 clock: no run yet. It runs once a day after the app is deployed."}
      </Text>
      {error ? (
        <Failure appearance="warning" title="Refresh failed" reason={error} next="The table below is from the last successful load." onRetry={load} />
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
      {page.rows.length > 0 ? (
        <Stack space="space.100">
          <Heading size="small">{`Verdicts now: ${checked} of ${page.rows.length} work item${page.rows.length === 1 ? "" : "s"} carry a change`}</Heading>
          <StatusKey counts={counts} />
        </Stack>
      ) : null}
      {page.rows.length === 0 ? (
        <EmptyState
          header={`No work items in ${page.project}`}
          description={`Changes filed in ${page.project} appear here with their verdict. Create a work item there and describe the change in its Margin panel.`}
        />
      ) : shown.length === 0 ? (
        <EmptyState header={EMPTY[filter].header} description={EMPTY[filter].description} />
      ) : (
        <Stack space="space.300">
          {changed.length > 0 ? (
            <DynamicTable
              head={HEAD}
              rows={changed.map((r) => ({ key: r.key, cells: cells(r, site) }))}
              rowsPerPage={25}
              isLoading={loading}
            />
          ) : null}
          {bare.length > 0 ? (
            <Stack space="space.100">
              <Heading size="small">{`No change recorded (${bare.length})`}</Heading>
              <Text>Work items with no change described in their Margin panel. They have no verdict to show.</Text>
              <DynamicTable
                head={BARE_HEAD}
                rows={bare.map((r) => ({ key: r.key, cells: bareCells(r, site) }))}
                rowsPerPage={25}
                isLoading={loading}
              />
            </Stack>
          ) : null}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Explorer />
  </React.StrictMode>,
);
