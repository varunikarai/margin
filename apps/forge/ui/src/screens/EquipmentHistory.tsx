/**
 * The equipment's history as the Teamwork Graph has it: incidents and other changes linked to
 * this item or naming its equipment, and the pages linked to it. Read as the viewing user, after
 * the verdict. Collapsed by default in the narrow issue context.
 */
import { router } from "@forge/bridge";
import { useEffect, useState } from "react";
import { plainError } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import type { GraphHistory, GraphItem } from "../types";

const WHY: Record<GraphItem["why"][number], string> = { linked: "linked to this item", "names-tag": "names the equipment" };

function Out({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        void router.open(href);
      }}
    >
      {children}
    </a>
  );
}

const Item = ({ i }: { i: GraphItem }) => (
  <li>
    <Out href={i.url}>{i.key}</Out> <span>{`${i.summary} · ${[i.date, i.status].filter(Boolean).join(" · ")} · ${i.why.map((w) => WHY[w]).join(", ")}`}</span>
  </li>
);

function Body({ tag }: { tag?: string }) {
  const [h, setH] = useState<GraphHistory | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setH(null);
    api.equipmentHistory(tag).then(setH, (e: unknown) => setH({ error: plainError(e) }));
  }, [tag, attempt]);
  if (!h) return <p className="muted">Reading the equipment history from the Teamwork Graph…</p>;
  if (h.error) {
    return (
      <Banner tone="warning" title="The equipment history could not be read" onRetry={() => setAttempt((n) => n + 1)}>
        <p>{plainError(h.error)}</p>
        <p>The verdict above does not depend on it.</p>
      </Banner>
    );
  }
  const incidents = h.incidents ?? [];
  const changes = h.changes ?? [];
  const pages = h.pages ?? [];
  const failed = h.failed ?? [];
  const empty = incidents.length + changes.length + pages.length === 0;
  return (
    <>
      <p className="muted">{`From the Teamwork Graph: what is linked to this item${tag ? `, and other work items that name ${tag}` : ""}. Only what you can see is shown.`}</p>
      {failed.length > 0 ? (
        <Banner tone="warning" title={empty ? "The equipment history could not be read" : "Part of the equipment history could not be read"}>
          {failed.map((f) => (
            <p key={f.query}>{`${f.query}: ${plainError(f.message)}`}</p>
          ))}
        </Banner>
      ) : null}
      {empty && failed.length === 0 ? (
        <p className="muted">{`Nothing recorded yet${tag ? ` for ${tag}` : ""}: no linked work items, incidents or pages. Link an incident or a datasheet to this item and it appears here.`}</p>
      ) : null}
      {incidents.length > 0 ? (
        <>
          <p className="label">{`Incidents (${incidents.length})`}</p>
          <ul className="graph-list">
            {incidents.map((i) => (
              <Item key={i.key} i={i} />
            ))}
          </ul>
        </>
      ) : null}
      {changes.length > 0 ? (
        <>
          <p className="label">{`Other changes and work items (${changes.length})`}</p>
          <ul className="graph-list">
            {changes.map((i) => (
              <Item key={i.key} i={i} />
            ))}
          </ul>
        </>
      ) : null}
      {pages.length > 0 ? (
        <>
          <p className="label">{`Pages and documents (${pages.length})`}</p>
          <ul className="graph-list">
            {pages.map((p) => (
              <li key={p.url}>
                <Out href={p.url}>{p.title}</Out>{" "}
                <span>{[p.kind === "confluence-page" ? "Confluence page" : "link", p.relationship, p.updated && `updated ${p.updated}`].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {h.truncated ? <p className="muted">The graph had more than was read; showing the first results.</p> : null}
    </>
  );
}

export function EquipmentHistory({ tag, collapsed }: { tag?: string; collapsed: boolean }) {
  const [open, setOpen] = useState(!collapsed);
  const title = `Equipment history${tag ? ` · ${tag}` : ""}`;
  return (
    <section className="panel-section">
      <h2 className="label section-title">{title}</h2>
      {collapsed ? (
        <Button kind="text" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide the equipment history" : "Show the equipment history"}
        </Button>
      ) : null}
      {open ? <Body tag={tag} /> : null}
    </section>
  );
}
