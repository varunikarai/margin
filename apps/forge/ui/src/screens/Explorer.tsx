/**
 * Plant explorer (jira:globalPage): every change in the MOC project with the verdict computed now,
 * the limit it is read by, and where its approval stands. Reads only.
 */
import { router, view } from "@forge/bridge";
import { Component, Fragment, type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { STATUS_ORDER, approvalText, plainError, tally, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Button } from "../parts/Button";
import { LimitBar } from "../parts/LimitBar";
import { PathDrawing } from "../parts/PathDrawing";
import { Sheet } from "../parts/Sheet";
import { StatusMark } from "../parts/StatusMark";
import type { ExplorerFilter, ExplorerPage, ExplorerRow } from "../types";
import { EMPTY, FILTERS, FILTER_LABEL, approvalView, clockText, headline, matches, pathCallout, statusMeaning, typeText } from "./explorerView";
import "./explorer.css";

/** Rows drawn before "Show more", as many as a page of the table held before. */
const STEP = 25;
/** From this width the path sheet fits beside the table; below it, a row opens in place. */
const WIDE = "(min-width: 1200px)";

const openItem = (url: string) => {
  router.open(url).catch((e: unknown) => console.error(`explorer: could not open ${url}: ${plainError(e)}`));
};

function ItemLink({ row, site }: { row: ExplorerRow; site: string }) {
  const open = (e: MouseEvent) => {
    e.preventDefault();
    openItem(row.url);
  };
  return (
    <a className="explorer-link num" href={`${site}${row.url}`} onClick={open}>
      {row.key}
    </a>
  );
}

function Banner({ title, tone, children, onRetry }: { title?: string; tone: "error" | "warning"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="explorer-banner" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <strong>{title ?? "Warning"}</strong>
      {children}
      {onRetry ? (
        <Button kind="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

function Approval({ row }: { row: ExplorerRow }) {
  const a = approvalView(row);
  return (
    <>
      <span className="explorer-approval" data-tone={a.tone}>
        {a.text}
      </span>
      {a.detail ? <span className="explorer-note">{a.detail}</span> : null}
    </>
  );
}

const Limit = ({ row }: { row: ExplorerRow }) =>
  row.governing ? (
    <LimitBar line={row.governing} check={row.governing.check} />
  ) : (
    <span className="explorer-note">No number: this verdict compared no value with a limit.</span>
  );

/** The chosen change: its pressure path and the sentences that go with it. */
export function RowDetail({ row }: { row: ExplorerRow }) {
  return (
    <Sheet title={row.map?.title ?? "Pressure path"} mark={row.key} grid>
      <div className="explorer-detail">
        {/* Hidden from screen readers: its label is the sentence under it. Still, since pointing
            down the table changes it with every row. */}
        {row.map ? (
          <div aria-hidden="true">
            <PathDrawing key={row.key} map={row.map} {...pathCallout(row)} animate={false} />
          </div>
        ) : null}
        <p className="explorer-path">{row.map ? row.map.line : "No pressure path to draw for this change."}</p>
        {row.verdict ? <p>{row.verdict.headline}</p> : null}
        {row.clock ? <p className="explorer-note">{row.clock}</p> : null}
        {/* Shown below 900 px only, where the table drops these columns. */}
        <dl className="explorer-facts">
          <dt className="label">Equipment</dt>
          <dd className="num">{row.tag ?? "-"}</dd>
          <dt className="label">Against its limit</dt>
          <dd>
            <Limit row={row} />
          </dd>
          <dt className="label">Approval</dt>
          <dd>
            <Approval row={row} />
          </dd>
          <dt className="label">Jira status</dt>
          <dd>{row.status}</dd>
        </dl>
      </div>
    </Sheet>
  );
}

interface Choice {
  /** Key of the row whose path is shown, or null. */
  chosen: string | null;
  onChoose: (key: string | null) => void;
  /** The sheet sits beside the table; otherwise the row opens in place. */
  wide: boolean;
}

function ChangeRow({ row, site, chosen, onChoose, wide }: { row: ExplorerRow; site: string } & Choice) {
  const on = chosen === row.key;
  // Beside the table, pointing at a row or moving focus into it is enough. In place, opening a row
  // moves the ones under it, so it takes a click (the row, or its button from the keyboard).
  const choose = () => onChoose(row.key);
  const reveal = wide ? { onMouseEnter: choose, onFocus: choose } : {};
  const click = (e: MouseEvent) => {
    if ((e.target as Element).closest("a")) return;
    onChoose(on && !wide ? null : row.key);
  };
  return (
    <tr data-row={row.key} data-chosen={on || undefined} onClick={click} {...reveal}>
      <td>
        <ItemLink row={row} site={site} />
      </td>
      <td className="explorer-wide-col explorer-tag num">{row.tag ?? "-"}</td>
      <td className="explorer-change">
        {row.summary}
        <span className="explorer-note">
          {typeText(row)}
          {row.overdue ? <strong className="explorer-overdue">Overdue</strong> : null}
        </span>
        {row.flagged ? <span className="explorer-note">{`The daily check flagged it on ${utc(row.flagged.at)}.`}</span> : null}
        {/* Its click bubbles to the row, which opens or closes it. */}
        {wide ? null : (
          <Button kind="text" className="explorer-toggle" aria-expanded={on} aria-label={`${on ? "Hide" : "Show"} details of ${row.key}`}>
            {on ? "Hide details" : "Show details"}
          </Button>
        )}
      </td>
      <td className="explorer-verdict">
        {row.verdict ? (
          <>
            <StatusMark status={row.verdict.status} />
            <span className="explorer-note">{approvalText(row.verdict.allowed)}</span>
          </>
        ) : null}
      </td>
      <td className="explorer-wide-col explorer-limit">
        <Limit row={row} />
      </td>
      <td className="explorer-wide-col">
        <Approval row={row} />
      </td>
      <td className="explorer-wide-col">{row.status}</td>
    </tr>
  );
}

/** "Show 25 more" under a long table, with how many are not drawn yet. */
const More = ({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) =>
  total > shown ? (
    <div className="explorer-more">
      <span>{`${shown} of ${total} shown.`}</span>
      <Button kind="secondary" onClick={onMore}>{`Show ${Math.min(STEP, total - shown)} more`}</Button>
    </div>
  ) : null;

function Changes({ rows, site, chosen, onChoose, wide }: { rows: ExplorerRow[]; site: string } & Choice) {
  const [limit, setLimit] = useState(STEP);
  const table = useRef<HTMLTableElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const drawn = rows.slice(0, limit);
  const row = drawn.find((r) => r.key === chosen);

  // Keep the sheet level with its row: Jira sizes this frame to its content and scrolls the page
  // around it, so a sticky sheet would stay at the top, out of sight of a row further down.
  // The observer keeps it level when the rows change height: a resized window, or the fonts arriving.
  useEffect(() => {
    const t = table.current;
    if (!t || !wide) return;
    const level = () => {
      const at = t.querySelector("tr[data-chosen]");
      if (!side.current || !at) return setTop(0);
      const rowTop = at.getBoundingClientRect().top - t.getBoundingClientRect().top;
      setTop(Math.max(0, Math.min(rowTop, t.offsetHeight - side.current.offsetHeight)));
    };
    level();
    const watch = new ResizeObserver(level);
    watch.observe(t);
    return () => watch.disconnect();
  }, [row, wide]);

  return (
    <div className="explorer-changes" data-wide={wide || undefined}>
      <div>
        <table ref={table} className="explorer-table">
          <caption className="explorer-sr">Changes: open ones first, worst verdict first</caption>
          <thead>
            <tr className="label">
              <th scope="col">Work item</th>
              <th scope="col" className="explorer-wide-col">Equipment</th>
              <th scope="col">Change</th>
              <th scope="col">Verdict now</th>
              <th scope="col" className="explorer-wide-col">Against its limit</th>
              <th scope="col" className="explorer-wide-col">Approval</th>
              <th scope="col" className="explorer-wide-col">Jira status</th>
            </tr>
          </thead>
          <tbody>
            {drawn.map((r) => (
              <Fragment key={r.key}>
                <ChangeRow row={r} site={site} chosen={chosen} onChoose={onChoose} wide={wide} />
                {!wide && r === row ? (
                  <tr className="explorer-open">
                    <td colSpan={7}>
                      <RowDetail row={r} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
        <More shown={drawn.length} total={rows.length} onMore={() => setLimit(limit + STEP)} />
      </div>
      {wide ? (
        <div>
          <div ref={side} style={{ marginTop: top }} aria-live="polite">
            {row ? (
              <RowDetail row={row} />
            ) : (
              <Sheet title="Pressure path" grid>
                <p className="explorer-hint">Point at a change, or move to it with the Tab key, to see where it puts pressure.</p>
              </Sheet>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Bare({ rows, site }: { rows: ExplorerRow[]; site: string }) {
  const [limit, setLimit] = useState(STEP);
  const drawn = rows.slice(0, limit);
  return (
    <section>
      <h2>{`No change recorded (${rows.length})`}</h2>
      <p className="explorer-sub">Work items with no change described in their Margin panel. They have no verdict to show.</p>
      <table className="explorer-table">
        <caption className="explorer-sr">Work items with no change recorded</caption>
        <thead>
          <tr className="label">
            <th scope="col">Work item</th>
            <th scope="col">Summary</th>
            <th scope="col">Jira status</th>
          </tr>
        </thead>
        <tbody>
          {drawn.map((r) => (
            <tr key={r.key}>
              <td>
                <ItemLink row={r} site={site} />
              </td>
              <td className="explorer-change">{r.summary}</td>
              <td>{r.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <More shown={drawn.length} total={rows.length} onMore={() => setLimit(limit + STEP)} />
    </section>
  );
}

const Empty = ({ header, description }: { header: string; description: string }) => (
  <Sheet title="Plant changes">
    <h2>{header}</h2>
    <p className="explorer-sub">{description}</p>
  </Sheet>
);

export interface ExplorerViewProps extends Choice {
  page: ExplorerPage | null;
  error: string | null;
  loading: boolean;
  filter: ExplorerFilter;
  onFilter: (f: ExplorerFilter) => void;
  onLoad: () => void;
  /** Site address, for the links' own href. */
  site: string;
}

/** The page for one state of the data. Holds no data of its own. */
export function ExplorerView({ page, error, loading, filter, onFilter, onLoad, site, ...choice }: ExplorerViewProps) {
  if (!page) {
    return (
      <main className="screen explorer">
        {loading ? (
          <Sheet title="Plant changes" grid>
            <p className="explorer-hint" role="status">
              Checking every change in the MOC project...
            </p>
          </Sheet>
        ) : (
          <Banner title="The plant explorer could not load" tone="error" onRetry={onLoad}>
            <p>{error ?? "No reason was given."}</p>
            <p>This page only reads, so nothing was changed. Try again; if it keeps failing, check that the MOC project exists and that you can browse it.</p>
          </Banner>
        )}
      </main>
    );
  }

  // Rows come sorted from the backend: open changes, closed ones, then items with no change.
  const shown = page.rows.filter((r) => matches(r, filter));
  const changed = shown.filter((r) => r.verdict);
  const bare = shown.filter((r) => !r.verdict);
  const checked = page.rows.filter((r) => r.verdict).length;
  const head = headline(page.rows);
  return (
    <main className="screen explorer" aria-busy={loading}>
      <header>
        {page.rows.length > 0 ? <h1>{head.text}</h1> : null}
        {page.rows.length > 0 && head.note ? <p>{head.note}</p> : null}
        <p className="explorer-sub">{`Every work item in ${page.project}. Verdicts are computed now against the plant data on record, ${utc(page.computedAt)}; opening this page records nothing.`}</p>
        <p className="explorer-sub">{clockText(page.clock)}</p>
      </header>
      {error ? (
        <Banner title="Refresh failed" tone="error" onRetry={onLoad}>
          <p>{error}</p>
          <p>The table below is from the last successful load.</p>
        </Banner>
      ) : null}
      {page.warnings.map((w) => (
        <Banner key={w} tone="warning">
          <p>{w}</p>
        </Banner>
      ))}
      {page.rows.length > 0 ? (
        <section>
          <h2>{`Verdicts now: ${checked} of ${page.rows.length} work item${page.rows.length === 1 ? "" : "s"} ${checked === 1 ? "carries" : "carry"} a change`}</h2>
          <ul className="explorer-tally">
            {tally(page.rows.map((r) => r.verdict?.status)).map(({ status, count }) => (
              <li key={status} data-status={status} data-zero={count === 0 || undefined}>
                <StatusMark status={status} />
                <span className="explorer-count num">{count}</span>
                <span className="explorer-meaning">{statusMeaning(status)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="explorer-bar">
        <div role="group" aria-label="Filter">
          {FILTERS.map((f) => (
            <Button key={f} kind={f === filter ? "primary" : "secondary"} aria-pressed={f === filter} onClick={() => onFilter(f)}>
              {`${FILTER_LABEL[f]} (${page.counts[f]})`}
            </Button>
          ))}
        </div>
        <Button kind="text" onClick={onLoad} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      </div>
      {page.rows.length === 0 ? (
        <Empty
          header={`No work items in ${page.project}`}
          description={`Changes filed in ${page.project} appear here with their verdict. Create a work item there and describe the change in its Margin panel.`}
        />
      ) : shown.length === 0 ? (
        <Empty {...EMPTY[filter]} />
      ) : (
        // A new filter starts its tables at the first rows again.
        <Fragment key={filter}>
          {changed.length > 0 ? <Changes rows={changed} site={site} {...choice} /> : null}
          {bare.length > 0 ? <Bare rows={bare} site={site} /> : null}
        </Fragment>
      )}
    </main>
  );
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const media = window.matchMedia(WIDE);
    const read = () => setWide(media.matches);
    read();
    media.addEventListener("change", read);
    return () => media.removeEventListener("change", read);
  }, []);
  return wide;
}

/** A fault while drawing says so, with a way back, where React would leave the page blank. */
class DrawGuard extends Component<{ children: ReactNode }, { failed: string | null }> {
  override state: { failed: string | null } = { failed: null };
  static getDerivedStateFromError(e: unknown) {
    return { failed: plainError(e) };
  }
  override render() {
    if (this.state.failed === null) return this.props.children;
    return (
      <main className="screen explorer">
        <Banner title="The plant explorer could not be drawn" tone="error" onRetry={() => this.setState({ failed: null })}>
          <p>{this.state.failed}</p>
          <p>This page only reads, so nothing was changed. The verdict is still on each work item, in its Margin panel.</p>
        </Banner>
      </main>
    );
  }
}

export function Explorer() {
  return (
    <DrawGuard>
      <LoadedExplorer />
    </DrawGuard>
  );
}

function LoadedExplorer() {
  const wide = useWide();
  const [site, setSite] = useState("");
  const [page, setPage] = useState<ExplorerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ExplorerFilter>("all");
  const [chosen, setChosen] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .getExplorer()
      .then((r) => {
        if ("error" in r) setError(r.error);
        else setPage(r);
      })
      .catch((e: unknown) => setError(plainError(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    // Only for the links' own address; a click opens them through the router either way.
    view.getContext().then((c) => setSite((c as { siteUrl?: string }).siteUrl ?? ""), () => undefined);
  }, []);

  return (
    <ExplorerView page={page} error={error} loading={loading} filter={filter} onFilter={setFilter} onLoad={load} site={site} chosen={chosen} onChoose={setChosen} wide={wide} />
  );
}
