/**
 * The verdict as HTML: the status, the headline, whether Jira's Approve
 * transition goes ahead, the four status lozenges, each limit as a bar, and
 * every check with its arithmetic, inputs, results and sources (the panel's
 * "show the maths"). Pure string building, so it is unit tested without a DOM.
 *
 * The words come from the app: STATUS and SOURCE_LOOK (look.ts), the gauge
 * (gauge.ts) and CHECK_NAMES. Nothing here judges a number.
 */

import { CHECK_NAMES, gauge } from "../../forge/src/frontend/gauge.ts";
import { SOURCE_LOOK, STATUS, STATUS_ORDER, approvalText, type Status } from "../../forge/src/frontend/look.ts";
import type { Assessment } from "./model.ts";

type Check = Assessment["checks"][number];

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ESC[c]!);

const shownUnit = (u: string) => (u === "degC" ? "°C" : u);

/** "Replacement in kind (C1)", as the panel titles a check. */
export const checkTitle = (id: string) => (CHECK_NAMES[id] && id !== "INPUT" && id !== "UNITS" ? `${CHECK_NAMES[id]} (${id})` : (CHECK_NAMES[id] ?? id));

export const lozenge = (s: Status) => `<span class="lozenge lz-${s}">${esc(STATUS[s].label)}</span>`;

/** The four statuses, worst first, with what each means; the verdict's own is marked. */
export function statusKey(current: Status): string {
  const items = STATUS_ORDER.map(
    (s) =>
      `<li class="key-item${s === current ? " is-current" : ""}"${s === current ? ' aria-current="true"' : ""}>` +
      `${lozenge(s)}<span class="key-meaning">${esc(STATUS[s].meaning)}</span>` +
      `${s === current ? '<span class="visually-hidden"> (this verdict)</span>' : ""}</li>`,
  ).join("");
  return `<ul class="status-key" aria-label="The four verdicts, worst first">${items}</ul>`;
}

function limitBars(a: Assessment): string {
  if (a.limits.length === 0) return "";
  const bars = a.limits.map((l) => {
    const c = a.checks.find((x) => x.checkId === l.checkId);
    const g = gauge(l, c ? { status: c.status, estimate: c.estimate } : undefined);
    const fill = (g.fill * 100).toFixed(1);
    const tick = (g.limitAt * 100).toFixed(1);
    return (
      `<div class="gauge">` +
      `<div class="gauge-head"><span class="lozenge gz-${g.color}">${esc(g.state.text)}</span><strong>${esc(g.title)}</strong></div>` +
      `<div class="gauge-track" role="img" aria-label="${esc(g.ariaLabel)}">` +
      `<div class="gauge-fill gz-${g.color}" style="width:${fill}%"></div>` +
      `<div class="gauge-tick" style="left:${tick}%"></div></div>` +
      `<p class="gauge-reading">${esc(g.reading)} · ${esc(g.margin)}</p></div>`
    );
  });
  return `<section class="limits" aria-label="Limits">${bars.join("")}</section>`;
}

function mathsDetail(c: Check): string {
  const m = c.maths;
  if (!m.formula && m.inputs.length === 0 && m.results.length === 0 && m.citations.length === 0) return "";
  const parts: string[] = [];
  if (m.formula) parts.push(`<p><strong>Formula:</strong> <code>${esc(m.formula)}</code></p>`);
  if (m.inputs.length) {
    const rows = m.inputs
      .map(
        (v) =>
          `<tr><th scope="row"><code>${esc(v.name)}</code></th><td class="num">${esc(`${v.value} ${shownUnit(v.unit)}`.trim())}</td>` +
          `<td>${v.source ? `<span class="src src-${v.source}">${esc(SOURCE_LOOK[v.source].text)}</span>` : ""}</td>` +
          `<td>${v.ref ? esc(v.ref) : ""}</td></tr>`,
      )
      .join("");
    parts.push(
      `<table class="maths-table"><caption>Inputs</caption><thead><tr><th scope="col">Field</th><th scope="col">Value</th>` +
        `<th scope="col">Source</th><th scope="col">Reference</th></tr></thead><tbody>${rows}</tbody></table>`,
    );
  }
  if (m.results.length) {
    const rows = m.results
      .map((v) => `<tr><th scope="row"><code>${esc(v.name)}</code></th><td class="num">${esc(`${v.value} ${shownUnit(v.unit)}`.trim())}</td></tr>`)
      .join("");
    parts.push(
      `<table class="maths-table"><caption>Results</caption><thead><tr><th scope="col">Result</th><th scope="col">Value</th></tr></thead><tbody>${rows}</tbody></table>`,
    );
  }
  if (m.citations.length) parts.push(`<p><strong>Rests on</strong></p><ul class="citations">${m.citations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`);
  if (c.formulaVersion) parts.push(`<p class="muted">Formula version ${esc(c.formulaVersion)}. Inputs are as recorded; results to six significant figures.</p>`);
  const n = m.inputs.length;
  return `<details class="maths" open><summary>Inputs and sources${n ? ` (${n})` : ""}</summary>${parts.join("")}</details>`;
}

function checkCard(c: Check): string {
  return (
    `<article class="check" aria-labelledby="check-${esc(c.checkId)}">` +
    `<header class="check-head"><h3 id="check-${esc(c.checkId)}">${esc(checkTitle(c.checkId))}</h3>${lozenge(c.status)}` +
    `${c.estimate ? '<span class="lozenge lz-estimate">estimate</span>' : ""}</header>` +
    `<ol class="arithmetic">${c.arithmetic.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` +
    `${c.notes.map((n) => `<p class="note">${esc(n)}</p>`).join("")}` +
    `${mathsDetail(c)}</article>`
  );
}

/** The verdict block: status, headline, Approve, the four lozenges, the limit bars. */
export function verdictBlock(a: Assessment): string {
  return (
    `<div class="verdict verdict-${a.status}">` +
    `<p class="verdict-status">${lozenge(a.status)}<span class="verdict-meaning">${esc(STATUS[a.status].meaning)}</span></p>` +
    `<p class="headline">${esc(a.headline)}</p>` +
    `<p class="approve ${a.allowed ? "approve-yes" : "approve-no"}"><span class="approve-label">Jira's Approve transition:</span> ` +
    `<strong>${esc(approvalText(a.allowed))}</strong></p>` +
    `${statusKey(a.status)}</div>` +
    limitBars(a)
  );
}

/** The four steps of the short tour: each is a link to a state of this page, so it can be shared or gone back to. */
export const STEPS: { hash: string; title: string; text: string }[] = [
  { hash: "#demo=change-1", title: "A bigger pump part", text: "20 mm more, and the exchanger's limit is broken. Refused." },
  { hash: "#demo=change-2", title: "Same part, next pump", text: "A stronger exchanger downstream. Allowed on to review." },
  { hash: "#demo=change-8&approved=change-4", title: "Two safe changes", text: "Each one is allowed alone. Together they are refused." },
  { hash: "#pump=P-101&impellerDiameter=245&speed=2950&shutoffHead=95&vendorCurve=0", title: "Now try to beat it", text: "Drag the impeller and watch the verdict move." },
];

export function stepsNav(current: string): string {
  const pump = current.startsWith("#pump=");
  return STEPS.map((s, i) => {
    const on = s.hash === current || (pump && s.hash.startsWith("#pump="));
    return `<li><a class="step${on ? " is-on" : ""}" href="${esc(s.hash)}"${on ? ' aria-current="step"' : ""}><strong>${i + 1}. ${esc(s.title)}</strong><span>${esc(s.text)}</span></a></li>`;
  }).join("");
}

/** What the approved change did to this verdict, in one line; empty when none is in force. */
export function togetherNote(a: Assessment, approved: string | undefined): string {
  if (!approved) return "";
  const text = a.together?.length
    ? a.allowed
      ? `Checked together with ${approved}, already approved: still allowed.`
      : `Checked together with ${approved}, already approved. Set "Already approved" to "Nothing yet" to see this change alone.`
    : a.allowed
      ? `${approved[0]!.toUpperCase()}${approved.slice(1)} is approved, but it is not on this change's pressure path, so it does not count.`
      : "This change is refused alone, so the approved one makes no difference.";
  return `<p class="together-note">${esc(text)}</p>`;
}

/** Every check the engine ran, in report order, with the full working. */
export function checksBlock(a: Assessment): string {
  return a.checks.map(checkCard).join("");
}

/** One line for screen readers when the verdict changes. */
export function announcement(a: Assessment): string {
  return `${a.status}: ${a.headline} Approve ${approvalText(a.allowed)}.`;
}

export function footer(a: Assessment): string {
  const when = a.computedAt ? a.computedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC").replace(/Z$/, " UTC") : "";
  return `Engine ${esc(a.engineVersion || "not run")}${when ? ` · evaluated ${esc(when)}` : ""}`;
}
