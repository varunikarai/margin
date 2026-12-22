/**
 * The page: wires the form to the model and the model to the view. The
 * editor is redrawn only when the mode or item changes, so a slider keeps its
 * focus while it is dragged; the verdict is redrawn on every input.
 */

import {
  APPROVABLE,
  DEMO_CHANGES,
  type Edit,
  type Mode,
  type State,
  approvedFor,
  bounded,
  changeOf,
  defaultsOf,
  demoFor,
  fieldsOf,
  fromHash,
  initialState,
  itemsOf,
  recorded,
  run,
  toHash,
  VENDOR_CURVE,
  BLOCKABLE,
} from "./model.ts";
import { type Proof, runProof, runPublished } from "./proof.ts";
import {
  type View,
  accidentsBlock,
  announcement,
  caseDetail,
  checksBlock,
  esc,
  footer,
  stepsNav,
  testBlock,
  togetherNote,
  verdictBlock,
  viewOf,
  viewsNav,
} from "./view.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let state: State = fromHash(location.hash, initialState());
let lastAnnounced = "";
let view: View = viewOf(location.hash);
let proof: Proof = runProof();

const FLAG_LABELS: Record<string, string> = {
  [VENDOR_CURVE]: "Vendor curve attached for the new impeller (otherwise C2 estimates the head)",
  [BLOCKABLE]: "Can be closed in at both ends while full of liquid",
};

/** "Already approved": one seeded change to put in force first. Not offered for the change it is itself. */
function approvedHtml(s: State): string {
  const opts = APPROVABLE.filter((a) => !(s.mode === "demo" && s.demo === a.slot));
  const radio = (slot: string, text: string, on: boolean) =>
    `<label class="demo-opt"><input type="radio" name="approved" value="${esc(slot)}"${on ? " checked" : ""}> ${esc(text)}</label>`;
  const now = approvedFor(s)?.slot;
  return (
    `<fieldset class="approved"><legend>Already approved on P-101</legend>` +
    radio("", "Nothing yet", now === undefined) +
    opts.map((a) => radio(a.slot, demoFor(a.slot).summary, a.slot === now)).join("") +
    `</fieldset>`
  );
}

function editorHtml(s: State): string {
  if (s.mode === "demo") {
    const d = demoFor(s.demo);
    const opts = DEMO_CHANGES.map(
      (x) => `<label class="demo-opt"><input type="radio" name="demo" value="${esc(x.slot)}"${x.slot === s.demo ? " checked" : ""}> ${esc(x.summary)}</label>`,
    ).join("");
    return `<fieldset class="demos"><legend>Eight seeded changes</legend>${opts}</fieldset><p class="demo-desc">${esc(d.description)}</p>${approvedHtml(s)}`;
  }
  const mode = s.mode;
  const e = s[mode];
  const items = itemsOf(mode)
    .map((t) => `<option value="${esc(t)}"${t === e.tag ? " selected" : ""}>${esc(t)}</option>`)
    .join("");
  const flags = Object.keys(e.flags)
    .map(
      (k) =>
        `<label class="flag"><input type="checkbox" data-flag="${esc(k)}"${e.flags[k] ? " checked" : ""}> ${esc(FLAG_LABELS[k] ?? k)}</label>`,
    )
    .join("");
  const fields = fieldsOf(mode, e.tag)
    .map((f) => {
      const id = `f-${f.field}`;
      const v = e.values[f.field];
      const rec = recorded(e.tag, f.field, f.unit);
      const unit = f.unit === "degC" ? "°C" : f.unit;
      const disabled = f.field === "shutoffHead" && !e.flags[VENDOR_CURVE] ? " disabled" : "";
      return (
        `<div class="field"><label for="${id}">${esc(f.label)} (${esc(unit)})</label>` +
        `<div class="field-row">` +
        (f.slider
          ? `<input type="range" aria-label="${esc(f.label)} slider" data-field="${esc(f.field)}" min="${f.min}" max="${f.max}" step="${f.step}" value="${v ?? f.min}"${disabled}>`
          : "") +
        `<input type="number" id="${id}" data-field="${esc(f.field)}" min="${f.min}" max="${f.max}" step="${f.step}" value="${v ?? ""}"${disabled}></div>` +
        `<p class="hint">On record: ${rec === null ? "none" : `${rec} ${esc(unit)}`}</p></div>`
      );
    })
    .join("");
  return (
    `<div class="field"><label for="item">Item</label><select id="item">${items}</select></div>` +
    flags +
    fields +
    (mode === "pump" ? approvedHtml(s) : "") +
    `<button type="button" id="reset">Back to the record</button>`
  );
}

/** How to find a control again after the editor is redrawn, so a keyboard user keeps their place. */
function controlOf(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !$("editor").contains(el)) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.dataset["flag"]) return `[data-flag="${CSS.escape(el.dataset["flag"])}"]`;
  const name = el.getAttribute("name");
  return name ? `input[name="${CSS.escape(name)}"]:checked` : null;
}

function drawEditor(): void {
  const focused = controlOf(document.activeElement);
  $("editor").innerHTML = editorHtml(state);
  if (focused) $("editor").querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) r.checked = r.value === state.mode;
}

function drawResult(): void {
  const a = run(state);
  const hash = toHash(state);
  $("steps").innerHTML = stepsNav(hash);
  $("result").innerHTML = verdictBlock(a) + togetherNote(a, approvedFor(state)?.name);
  $("checks").innerHTML = checksBlock(a);
  $("footer").innerHTML = footer(a);
  $("change-json").textContent = JSON.stringify(changeOf(state), null, 2);
  if (view === "change") history.replaceState(null, "", hash);
  $<HTMLAnchorElement>("permalink").href = hash;
  keepChangeLink();
  const line = announcement(a);
  if (line !== lastAnnounced) {
    $("announce").textContent = line;
    lastAnnounced = line;
  }
}

/** "Try a change" goes back to the change being edited, not to the first one. */
function keepChangeLink(): void {
  $("views").querySelector("a.view")?.setAttribute("href", toHash(state));
}

/** Show one of the three views. The change view keeps its state while another is open. */
function drawView(): void {
  $("views").innerHTML = viewsNav(view);
  keepChangeLink();
  for (const v of ["change", "test", "accidents"] as const) $(`view-${v}`).hidden = v !== view;
  if (view === "accidents" && !$("view-accidents").innerHTML) $("view-accidents").innerHTML = accidentsBlock(runPublished());
  if (view === "test" && !$("view-test").innerHTML) $("view-test").innerHTML = testBlock(proof);
}

function runTest(): void {
  const t0 = performance.now();
  proof = runProof();
  $("view-test").innerHTML = testBlock(proof, performance.now() - t0);
  $("run-test").focus({ preventScroll: true });
}

function currentEdit(): Edit | undefined {
  return state.mode === "demo" ? undefined : state[state.mode];
}

function setEdit(e: Edit): void {
  if (state.mode === "demo") return;
  state = { ...state, [state.mode]: e };
}

document.addEventListener("input", (ev) => {
  const t = ev.target as HTMLInputElement;
  const e = currentEdit();
  if (t.dataset["field"] && e) {
    const v = t.value.trim() === "" ? null : Number(t.value);
    if (v !== null && !Number.isFinite(v)) return;
    setEdit({ ...e, values: { ...e.values, [t.dataset["field"]]: v === null ? null : bounded(v) } });
    // Keep the slider and the number box for the same field in step.
    for (const other of document.querySelectorAll<HTMLInputElement>(`[data-field="${t.dataset["field"]}"]`)) {
      if (other !== t && v !== null) other.value = String(v);
    }
    drawResult();
  }
});

document.addEventListener("change", (ev) => {
  const t = ev.target as HTMLInputElement | HTMLSelectElement;
  if (t.getAttribute("name") === "mode") {
    state = { ...state, mode: t.value as Mode };
    drawEditor();
    drawResult();
  } else if (t.getAttribute("name") === "demo") {
    state = { ...state, demo: t.value };
    drawEditor();
    drawResult();
  } else if (t.getAttribute("name") === "approved") {
    state = { ...state, approved: t.value || null };
    drawResult();
  } else if (t.id === "item" && state.mode !== "demo") {
    setEdit(defaultsOf(state.mode, t.value));
    drawEditor();
    drawResult();
  } else if (t instanceof HTMLInputElement && t.dataset["flag"]) {
    const e = currentEdit();
    if (!e) return;
    setEdit({ ...e, flags: { ...e.flags, [t.dataset["flag"]]: t.checked } });
    drawEditor();
    drawResult();
  } else if (t.id === "theme") {
    applyTheme(t.value);
  }
});

document.addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement;
  // On a phone the verdict sits below the form, so a tour step has to bring it into view.
  if (t.closest("a.step") && matchMedia("(max-width: 52rem)").matches) setTimeout(() => $("verdict").scrollIntoView({ block: "start" }), 60);
  if (t.id === "skip") {
    const target = view === "change" ? $("verdict") : $(`view-${view}`);
    target.tabIndex = -1;
    target.focus();
  } else if (t.id === "run-test") {
    runTest();
  } else if (t.dataset["case"]) {
    const row = proof.rows.find((r) => r.c.id === t.dataset["case"]);
    if (!row) return;
    $("case-detail").innerHTML = caseDetail(row);
    for (const b of document.querySelectorAll<HTMLElement>("[data-case]")) b.classList.toggle("is-picked", b.dataset["case"] === row.c.id);
    $("case-detail").scrollIntoView({ block: "nearest" });
  } else if (t.id === "reset" && state.mode !== "demo") {
    setEdit(defaultsOf(state.mode, state[state.mode].tag));
    drawEditor();
    drawResult();
  }
});

window.addEventListener("hashchange", () => {
  const next = viewOf(location.hash);
  if (next !== view) {
    view = next;
    drawView();
    window.scrollTo(0, 0);
  }
  if (view !== "change" || location.hash === toHash(state)) return;
  state = fromHash(location.hash, state);
  drawEditor();
  drawResult();
});

function applyTheme(v: string): void {
  if (v === "light" || v === "dark") document.documentElement.dataset["theme"] = v;
  else delete document.documentElement.dataset["theme"];
  try {
    localStorage.setItem("margin-playground-theme", v);
  } catch {
    /* storage may be off; the theme still applies for this visit */
  }
}

let saved = "auto";
try {
  saved = localStorage.getItem("margin-playground-theme") ?? "auto";
} catch {
  /* no storage */
}
$<HTMLSelectElement>("theme").value = saved;
applyTheme(saved);
drawEditor();
drawResult();
drawView();
