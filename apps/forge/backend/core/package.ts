/**
 * The MOC package: the review record for one plant change, as a Confluence
 * page in storage format (XHTML). Pure: everything it shows is passed in, and
 * nothing here calls the network or a language model.
 *
 * Every number on the page is engine output copied as it is: the verdict, the
 * limits and each check's arithmetic come from the verdict record this
 * package was written from; the headroom beside each limit is the panel
 * gauge's own reading. The equipment history is whatever the Teamwork Graph
 * returned, and the sign-off table is left empty for people to fill in.
 *
 * All text that comes from a person or a record (summaries, descriptions,
 * equipment names, graph titles) is escaped, and only http(s) links are
 * written as links, so nothing typed into Jira can add markup to the page.
 */

import type { Equipment, Status } from "@margin/engine";
import { gauge } from "../../src/frontend/gauge.ts";
import { parseChange } from "./change.ts";
import { CHECK_NAMES } from "./explain.ts";
import type { EquipmentHistory, HistoryItem } from "./graph.ts";
import { type VerdictRecord, describeChange, utc } from "./history.ts";
import { fieldLabel } from "./records.ts";
import { type Assessment, nextStep } from "./verdict.ts";

export interface PackageInput {
  issue: { key: string; url: string; summary?: string };
  /** The change JSON exactly as it was checked (undefined when none is recorded). */
  raw: unknown;
  /** The plant record of the equipment the change is on, when there is one. */
  equipment?: Equipment;
  /** The engine's answer for this package's run. */
  assessment: Assessment;
  /** The verdict record of this package's run (its hashes are the package's own). */
  record: VerdictRecord;
  /** The item's verdict history, newest first (this package's run included). */
  history: VerdictRecord[];
  /** The equipment history from the Teamwork Graph, or why it could not be read. */
  graph: { history?: EquipmentHistory; error?: string };
  /** The person who asked for the package. */
  requestedBy?: { accountId?: string };
}

/** The page title: one page per work item, so re-writing it finds and updates the same page. */
export function packageTitle(issueKey: string): string {
  return `MOC package · ${issueKey}`;
}

/** Rows of verdict history shown on the page; the rest stay in the panel. */
export const HISTORY_ROWS = 25;

/** People who sign an MOC off, in the usual order. The table is left empty on purpose. */
export const SIGN_OFF_ROLES = [
  "Change owner (proposer)",
  "Process engineer",
  "Operations / area authority",
  "Maintenance",
  "Process safety reviewer",
  "MOC approver",
] as const;

// XML 1.0 forbids most control characters; a stray one would make Confluence refuse the whole page.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Escape text for XHTML content or a double-quoted attribute. */
export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(CONTROL, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A link only when the URL is http(s); anything else (javascript:, data:, relative) is shown as text. */
export function link(url: string | undefined, text: string): string {
  if (url && /^https?:\/\/[^\s"<>]+$/i.test(url.trim())) return `<a href="${esc(url.trim())}">${esc(text)}</a>`;
  return esc(text);
}

const STATUS_COLOUR: Record<Status, string> = { BLOCK: "Red", NEEDS_DATA: "Yellow", NEEDS_MOC: "Blue", PASS: "Green" };

/** In storage format "warning" is the red panel, "note" the yellow one, "info" blue and "tip" green. */
const STATUS_PANEL: Record<Status, string> = { BLOCK: "warning", NEEDS_DATA: "note", NEEDS_MOC: "info", PASS: "tip" };

function lozenge(title: string, colour: string): string {
  return `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${esc(colour)}</ac:parameter><ac:parameter ac:name="title">${esc(title)}</ac:parameter></ac:structured-macro>`;
}

function panel(kind: string, title: string, body: string): string {
  return `<ac:structured-macro ac:name="${esc(kind)}"><ac:parameter ac:name="title">${esc(title)}</ac:parameter><ac:rich-text-body>${body}</ac:rich-text-body></ac:structured-macro>`;
}

function user(accountId: string | undefined): string | undefined {
  if (!accountId || !/^[A-Za-z0-9:_-]{1,128}$/.test(accountId)) return undefined;
  return `<ac:link><ri:user ri:account-id="${esc(accountId)}" /></ac:link>`;
}

/** Two-column facts: a header cell naming each row, then its value. Values are markup already. */
function facts(rows: [string, string][]): string {
  return `<table><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</tbody></table>`;
}

function table(head: string[], rows: string[][]): string {
  const th = `<tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>`;
  const trs = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  return `<table><tbody>${th}${trs}</tbody></table>`;
}

const SOURCE_WORDS: Record<string, string> = {
  VENDOR: "vendor curve",
  DATASHEET: "datasheet",
  ESTIMATE: "estimate",
  USER: "proposer",
};

interface Measuredish {
  value: unknown;
  unit?: unknown;
  source?: unknown;
  ref?: unknown;
}

function isMeasured(v: unknown): v is Measuredish {
  return v !== null && typeof v === "object" && "value" in v;
}

/** "260 mm", "98 m", or a plain value. */
function shown(v: unknown): string {
  if (v === undefined) return "not on record";
  if (isMeasured(v)) return `${String(v.value)} ${typeof v.unit === "string" ? v.unit : ""}`.trim();
  return typeof v === "string" ? v : JSON.stringify(v);
}

function sourceOf(v: unknown): string {
  if (!isMeasured(v)) return "";
  const s = typeof v.source === "string" ? (SOURCE_WORDS[v.source] ?? v.source) : "";
  return [s, typeof v.ref === "string" ? v.ref : ""].filter(Boolean).join(", ");
}

function changeSection(i: PackageInput): string {
  const { raw, equipment: eq, issue } = i;
  const out: string[] = ["<h2>1. The change</h2>"];
  let parsed: ReturnType<typeof parseChange> | undefined;
  try {
    parsed = parseChange(issue.key, raw);
  } catch {
    parsed = undefined;
  }
  const eqText = eq ? `${eq.tag}${eq.name ? ` · ${eq.name}` : ""} (${eq.kind})` : parsed ? `${parsed.assetTag} (not in the plant register)` : "none recorded";
  const rows0: [string, string][] = [
    ["Work item", link(issue.url, issue.key) + (issue.summary ? ` · ${esc(issue.summary)}` : "")],
    ["Equipment", esc(eqText)],
  ];
  if (parsed) {
    rows0.push(["Change type", esc(parsed.type === "temporary" ? "Temporary" : "Permanent")]);
    if (parsed.type === "temporary") rows0.push(["Approved until", esc(parsed.expiry ?? "no end date recorded")]);
    const notes = parsed.newSpec["notes"];
    if (typeof notes === "string" && notes.trim()) rows0.push(["Description (recorded, never used as a design value)", esc(notes)]);
  }
  out.push(facts(rows0));
  if (!parsed) {
    out.push(`<p>${esc(raw === undefined ? "No change is recorded on this work item." : `The recorded change could not be read: ${describeChange(raw)}.`)}</p>`);
    return out.join("");
  }
  const c = parsed;
  const fields = Object.keys(c.newSpec).filter((k) => k !== "notes");
  const rows = fields.map((k) => {
    // Own keys only, as for the label: oldSpec.constructor would be Object itself.
    const before = (Object.hasOwn(c.oldSpec, k) ? c.oldSpec[k] : undefined) ?? (eq && Object.hasOwn(eq.design, k) ? eq.design[k] : undefined);
    const after = c.newSpec[k];
    return [esc(fieldLabel(k)), esc(shown(before)), `<strong>${esc(shown(after))}</strong>`, esc(sourceOf(after))];
  });
  out.push(rows.length ? table(["Quantity", "On record", "Proposed", "Proposed value from"], rows) : "<p>The change sets no design values.</p>");
  return out.join("");
}

function verdictSection(i: PackageInput): string {
  const { assessment: a, record: r } = i;
  const rows: [string, string][] = [
    ["Verdict", `${lozenge(a.status, STATUS_COLOUR[a.status])} ${esc(a.allowed ? "Approval may proceed" : "Approval is refused")}`],
    ["Headline", esc(a.headline)],
    ["Checked at", esc(utc(r.at))],
    ["Engine version", esc(r.engineVersion || "not run (input could not be read)")],
    ["Verdict record", `<code>${esc(r.id)}</code>`],
    ["Change hash (SHA-256)", `<code>${esc(r.changeHash)}</code>`],
    ["Plant-data hash (SHA-256)", `<code>${esc(r.plantHash)}</code>`],
  ];
  return [
    "<h2>2. Verdict</h2>",
    facts(rows),
    `<p>The record above is stored by the app and can be replayed from the Margin panel on ${esc(i.issue.key)}: it re-runs the engine on the stored change and plant data and says whether the result is reproduced.</p>`,
  ].join("");
}

function limitsSection(a: Assessment): string {
  const out = ["<h2>3. Limits</h2>"];
  if (!a.limits.length) {
    out.push("<p>No check compared a value with a design limit for this change. Each check's own result is in section 4.</p>");
    return out.join("");
  }
  const rows = a.limits.map((l) => {
    const g = gauge(l);
    return [
      esc(`${l.checkId} · ${CHECK_NAMES[l.checkId] ?? l.checkId}`),
      esc(l.name),
      esc(`${l.value.toFixed(2)} ${l.unit}`),
      esc(`${l.limit.toFixed(2)} ${l.unit}`),
      esc(g.margin),
      lozenge(g.state.text, l.carriedBy ? "Yellow" : l.exceeded ? "Red" : "Green"),
    ];
  });
  out.push(table(["Check", "Limit", "Value", "Limit value", "Headroom", "Result"], rows));
  return out.join("");
}

function checksSection(a: Assessment): string {
  const out = ["<h2>4. Checks and arithmetic</h2>"];
  for (const c of a.checks) {
    const name = CHECK_NAMES[c.checkId] ?? c.checkId;
    const meta = [c.formulaVersion ? `formula ${c.formulaVersion}` : "", c.estimate ? "uses an estimate" : "no estimate"].filter(Boolean).join(" · ");
    out.push(`<h3>${esc(`${c.checkId} · ${name}`)} ${lozenge(c.status, STATUS_COLOUR[c.status])}</h3>`);
    out.push(`<p><em>${esc(meta)}</em></p>`);
    if (c.estimate) out.push(panel("note", "Estimate", `<p>${esc("This result rests on an estimate (for example the affinity-law shutoff head). A vendor curve value replaces it.")}</p>`));
    out.push(c.arithmetic.length ? `<ol>${c.arithmetic.map((s) => `<li><code>${esc(s)}</code></li>`).join("")}</ol>` : "<p>No arithmetic recorded.</p>");
    if (c.notes.length) out.push(`<ul>${c.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`);
  }
  return out.join("");
}

function itemRows(items: HistoryItem[]): string[][] {
  return items.map((x) => [link(x.url, x.key), esc(x.date ?? ""), esc(x.summary), esc(x.status), esc(x.why.map((w) => (w === "linked" ? "linked" : "names the equipment")).join(", "))]);
}

function graphSection(i: PackageInput): string {
  const tag = i.equipment?.tag ?? i.assessment.assetTag;
  const out = [`<h2>5. Equipment history${tag && tag !== "?" ? ` · ${esc(tag)}` : ""}</h2>`];
  const h = i.graph.history;
  if (!h) {
    out.push(panel("note", "Not read", `<p>${esc(`The equipment history could not be read from the Teamwork Graph: ${i.graph.error ?? "no answer"}.`)}</p>`));
    return out.join("");
  }
  out.push(`<p>${esc("From the Teamwork Graph, read as the person who wrote this package: work items linked to this one or naming the equipment, and the pages linked to it.")}</p>`);
  if (h.failed.length) {
    out.push(panel("note", "Partly read", `<ul>${h.failed.map((f) => `<li>${esc(`${f.query}: ${f.message}`)}</li>`).join("")}</ul>`));
  }
  const head = ["Work item", "Date", "Summary", "Status", "Why it is here"];
  out.push(`<h3>${esc(`Incidents (${h.incidents.length})`)}</h3>`);
  out.push(h.incidents.length ? table(head, itemRows(h.incidents)) : "<p>None recorded.</p>");
  out.push(`<h3>${esc(`Other changes and work items (${h.changes.length})`)}</h3>`);
  out.push(h.changes.length ? table(head, itemRows(h.changes)) : "<p>None recorded.</p>");
  // The package page links itself to the item, so the graph lists it once written; it is not history.
  const own = packageTitle(i.issue.key);
  const pages = h.pages.filter((p) => p.title !== own);
  out.push(`<h3>${esc(`Datasheets and documents (${pages.length})`)}</h3>`);
  out.push(
    pages.length
      ? `<ul>${pages.map((p) => `<li>${link(p.url, p.title)}${p.relationship || p.updated ? esc(` · ${[p.relationship, p.updated && `updated ${p.updated}`].filter(Boolean).join(" · ")}`) : ""}</li>`).join("")}</ul>`
      : "<p>None linked.</p>",
  );
  if (h.truncated) out.push("<p>The graph had more than was read; the first results are shown.</p>");
  return out.join("");
}

const SURFACE_WORDS: Record<string, string> = {
  validator: "Workflow transition",
  "panel-save": "Saved in the panel",
  "panel-recheck": "Re-check",
  "panel-view": "New version seen",
  check_change: "Rovo / MCP check",
  explain_verdict: "Rovo / MCP explain",
  "verdict-comment": "Rovo verdict comment",
  "moc-package": "MOC package",
};

function historySection(i: PackageInput): string {
  const shown = i.history.slice(0, HISTORY_ROWS);
  const rows = shown.map((r) => [
    esc(utc(r.at)),
    esc(SURFACE_WORDS[r.surface] ?? r.surface),
    lozenge(r.status, STATUS_COLOUR[r.status]),
    esc(r.allowed ? "allowed" : "refused"),
    `<code>${esc(r.changeHash.slice(0, 12))}</code>`,
    `<code>${esc(r.plantHash.slice(0, 12))}</code>`,
    esc(r.engineVersion),
  ]);
  const more = i.history.length - shown.length;
  return [
    "<h2>6. Verdict history</h2>",
    `<p>${esc("Every engine run on this work item, newest first, with the hash of the change it checked and of the plant data it used. Equal hashes mean the same input.")}</p>`,
    rows.length ? table(["When", "Run by", "Verdict", "Approval", "Change hash", "Plant hash", "Engine"], rows) : "<p>No runs recorded.</p>",
    more > 0 ? `<p>${esc(`${more} earlier run${more === 1 ? "" : "s"} in the Margin panel.`)}</p>` : "",
  ].join("");
}

function signOffSection(): string {
  return [
    "<h2>7. Sign-off</h2>",
    `<p>${esc("Margin refuses a change that breaks a design limit; it never approves one. Approval is these signatures.")}</p>`,
    table(
      ["Role", "Name", "Decision", "Date", "Comment"],
      SIGN_OFF_ROLES.map((r) => [`<strong>${esc(r)}</strong>`, "", "", "", ""]),
    ),
  ].join("");
}

/** The whole page body in Confluence storage format. */
export function packageBody(i: PackageInput): string {
  const a = i.assessment;
  const who = user(i.requestedBy?.accountId);
  const intro = [
    `<p>Review record for the plant change on ${link(i.issue.url, i.issue.key)}, written by Margin from verdict record <code>${esc(i.record.id)}</code>${who ? ` for ${who}` : ""}.`,
    ` Every value and line of arithmetic below is the deterministic engine's output; no language model wrote or computed any of it.`,
    ` Write the package again from the Margin panel to bring it up to date: edits made on this page are replaced.</p>`,
  ].join("");
  const summary = panel(
    STATUS_PANEL[a.status],
    `${a.status} · ${a.allowed ? "approval may proceed" : "approval refused"}`,
    `<p><strong>${esc(a.headline)}</strong></p><p>${esc(`Next: ${nextStep(a)}`)}</p>`,
  );
  return [summary, intro, changeSection(i), verdictSection(i), limitsSection(a), checksSection(a), graphSection(i), historySection(i), signOffSection()].join("");
}
