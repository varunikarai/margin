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
import { PLANT } from "./model.ts";
import { plainWords } from "./plain.ts";
import { type GateId, type Proof, type ProofRow, type Published, GATE_WORDS, GROUPS, caseTitle, matchesPublished } from "./proof.ts";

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
      `<p class="gauge-limit" aria-hidden="true" style="--at:${tick}%"><span>Built for ${esc(l.limit.toFixed(2))}</span></p>` +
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
    `<p class="plain">${esc(plainWords(a, PLANT)).replace(/[A-Z]+-\d+/g, (tag) => `<span class="tag">${tag}</span>`)}</p>` +
    `<p class="approve ${a.allowed ? "approve-yes" : "approve-no"}"><span class="approve-label">Jira's Approve transition:</span> ` +
    `<strong>${esc(approvalText(a.allowed))}</strong></p>` +
    `${limitBars(a)}` +
    `<p class="headline"><span class="headline-label">On the Jira work item:</span> ${esc(a.headline)}</p>` +
    `${a.limits.length ? '<p class="muted unit-note">barg is bar above the air pressure around us, as a tyre gauge reads.</p>' : ""}` +
    `${statusKey(a.status)}</div>`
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

// ---------------------------------------------------------------- the three views

export type View = "change" | "test" | "accidents";
export const VIEWS: { id: View; hash: string; title: string; text: string }[] = [
  { id: "change", hash: "#demo=change-1", title: "Try a change", text: "Drag a pump part and watch the verdict move" },
  { id: "test", hash: "#test", title: "Run our whole test", text: "42 changes, three ways to approve them" },
  { id: "accidents", hash: "#accidents", title: "Real accidents", text: "Four published changes, and the one we miss" },
];

export const viewOf = (hash: string): View => (hash === "#test" ? "test" : hash === "#accidents" ? "accidents" : "change");

export function viewsNav(current: View): string {
  return VIEWS.map(
    (v) =>
      `<li><a class="view${v.id === current ? " is-on" : ""}" href="${v.hash}"${v.id === current ? ' aria-current="page"' : ""}>` +
      `<strong>${esc(v.title)}</strong><span>${esc(v.text)}</span></a></li>`,
  ).join("");
}

// ---------------------------------------------------------------- the 42-case test

const GATE_IDS: readonly GateId[] = ["status-only", "checklist", "margin"];

/** Why a gate answered as it did; Margin's checks by name, worst first, not by code. */
const answerReason = (r: ProofRow, id: GateId): string => {
  const a = r.answers[id];
  const checks = Object.entries(a.checks ?? {}).sort((x, y) => STATUS_ORDER.indexOf(x[1]) - STATUS_ORDER.indexOf(y[1]));
  if (checks.length === 0) return a.reason[0]!.toUpperCase() + a.reason.slice(1);
  return checks.map(([c, s]) => `${CHECK_NAMES[c] ?? c}: ${STATUS[s].meaning}`).join("; ");
};

const answerWords = (r: ProofRow, id: GateId): string => {
  const a = r.answers[id];
  if (a.right) return a.allowed ? "Lets it through, correctly" : "Stops it, correctly";
  return a.allowed ? "Lets it through, and should not" : "Stops it, and need not";
};

/** One gate: its headline count, and a mark for every case. */
function gateRow(p: Proof, id: GateId, done: boolean): string {
  const s = p.scores[id];
  let n = 0;
  const groups = GROUPS.map((g) => {
    const marks = p.rows
      .filter((r) => r.group === g.id)
      .map((r) => {
        const ok = r.answers[id].right;
        const at = n++;
        return (
          `<button type="button" class="mark ${done ? (ok ? "is-right" : "is-wrong") : "is-blank"}" style="--at:${at}" data-case="${esc(r.c.id)}"${done ? "" : " disabled"}` +
          ` aria-label="${esc(`${r.c.id}, ${caseTitle(r.c)}${done ? `: ${answerWords(r, id)}` : ""}`)}">${done && !ok ? "×" : ""}</button>`
        );
      })
      .join("");
    return `<div class="mark-group"><span class="mark-title">${esc(g.title)} (${p.sizes[g.id]})</span><div class="marks">${marks}</div></div>`;
  }).join("");
  const count = done
    ? `<p class="gate-count"><strong>${s.wronglyApproved}</strong><span>of ${p.sizes.refuse} changes that must be refused get approved</span></p>`
    : `<p class="gate-count is-waiting"><strong>?</strong><span>of ${p.sizes.refuse} changes that must be refused get approved</span></p>`;
  return (
    `<article class="gate gate-${id}" aria-labelledby="gate-${id}"><div class="gate-head"><h3 id="gate-${id}">${esc(GATE_WORDS[id].name)}</h3>` +
    `<p>${esc(GATE_WORDS[id].text)}</p>${count}</div><div class="gate-marks">${groups}</div></article>`
  );
}

/** What every gate did with one case, and what was expected of it. */
export function caseDetail(r: ProofRow): string {
  const rows = GATE_IDS.map((id) => {
    const a = r.answers[id];
    return `<tr><th scope="row">${esc(GATE_WORDS[id].name)}</th><td>${esc(answerWords(r, id))}</td><td>${a.verdict ? `${lozenge(a.verdict)} ` : ""}${esc(answerReason(r, id))}</td></tr>`;
  }).join("");
  return (
    `<h3>${esc(r.c.id)}: ${esc(caseTitle(r.c))}</h3>` +
    `<p><strong>Expected:</strong> ${lozenge(r.c.expected.verdict)} ${esc(r.c.expected.rationale)}</p>` +
    `<table class="maths-table"><thead><tr><th scope="col">Way to approve</th><th scope="col">Result</th><th scope="col">Why</th></tr></thead><tbody>${rows}</tbody></table>`
  );
}

/** The test view before (`ms` undefined) and after a run. */
export function testBlock(p: Proof, ms?: number): string {
  const done = ms !== undefined;
  const wrong = p.rows.filter((r) => !r.answers.margin.right);
  const m = p.scores.margin;
  return (
    `<div class="proof-head"><div><h2 id="test-h">Don't take our word for it</h2>` +
    `<p>We wrote down the right answer for ${p.rows.length} plant changes before we wrote the test that checks them. ` +
    `Press the button and your browser decides every one of them, three ways.</p></div>` +
    `<button type="button" id="run-test" class="primary">${done ? "Run it again" : `Run all ${p.rows.length}`}</button></div>` +
    `<div class="gates${done ? " is-done" : ""}">${GATE_IDS.map((id) => gateRow(p, id, done)).join("")}</div>` +
    (done
      ? `<p class="proof-note" role="status"><strong>Margin made the right decision on ${m.right} of ${p.rows.length}.</strong> ` +
        `${p.rows.length * GATE_IDS.length} decisions, worked out on your device in ${ms < 1 ? "under 1" : Math.round(ms)} ms. ` +
        `${matchesPublished(p) ? "Every count matches our published results." : "These counts differ from our published results."}</p>` +
        `<section id="case-detail" class="case-detail" aria-live="polite"><p class="muted">Pick any square to see that change.</p></section>` +
        `<section class="misses"><h3>Where Margin is wrong</h3>${wrong.map((r) => `<div class="miss">${caseDetail(r)}</div>`).join("")}</section>`
      : "") +
    `<p class="muted">This is not a rate from a real plant. We built 7 of the changes from public accident reports, with assumed values marked, and made up the other 35 to try each check and its edges. ` +
    `<a href="https://github.com/varunikarai/margin/blob/main/benchmark/README.md">How the test was set up</a></p>`
  );
}

// ---------------------------------------------------------------- published changes

export function accidentsBlock(list: readonly Published[]): string {
  const cards = list
    .map(
      (x) =>
        `<article class="story story-${x.status}" aria-labelledby="${esc(x.id)}"><header><h3 id="${esc(x.id)}">${esc(x.place)}</h3><p class="story-years">Changed in ${esc(x.year)}<span>${esc(x.after)}</span></p></header>` +
        `<p>${esc(x.change)}</p>` +
        `<div class="story-verdict">${lozenge(x.status)}<strong>${x.status === "PASS" ? "Missed" : x.allowed ? "Sent to review" : "Approval refused"}</strong></div>` +
        `<p>${esc(x.says)}</p>` +
        `<details class="maths"><summary>Show the working</summary>${x.results
          .map((r) => `<h4>${esc(checkTitle(r.checkId))} ${lozenge(r.status)}</h4><ol class="arithmetic">${r.arithmetic.map((l) => `<li>${esc(l)}</li>`).join("")}</ol>`)
          .join("")}</details>` +
        `<p class="muted">Source: <a href="${esc(x.report.url)}">${esc(x.report.title)}</a>, ${esc(x.pages)}</p></article>`,
    )
    .join("");
  return (
    `<div class="proof-head"><div><h2 id="accidents-h">Changes that really happened</h2>` +
    `<p>We gave Margin four changes from public accident reports, using only the values those reports print. It stops one, sends two to review and misses one.</p></div></div>` +
    `<div class="stories">${cards}</div>` +
    `<p class="muted">This shows what Margin says about each change as the report describes it. It does not show that any accident would have gone differently. The report authors have no part in Margin. ` +
    `Our test of 42 changes also uses these, with some missing values assumed and marked, so a verdict there can differ. ` +
    `<a href="https://github.com/varunikarai/margin/blob/main/docs/REAL-CASE-REPLAY.md">Every input, with its page</a></p>`
  );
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
  return `${a.status}: ${a.headline} Jira's Approve transition: ${approvalText(a.allowed)}.`;
}

export function footer(a: Assessment): string {
  const when = a.computedAt ? a.computedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC").replace(/Z$/, " UTC") : "";
  return `Engine ${esc(a.engineVersion || "not run")}${when ? ` · evaluated ${esc(when)}` : ""}`;
}
