// Draws the README's animated SVGs into docs/img/readme/, light and dark:
//   node docs/shots/svg.mjs
// Pure CSS keyframes (GitHub serves repo SVGs as images: no script, no external fonts), with
// IBM Plex subset to ASCII and embedded (docs/shots/fonts, SIL OFL). Every number drawn here
// is the engine's: P-101 260 mm (MOC-23), B7 on MOC-26 + MOC-33, and the README's measured lines.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const OUT = new URL("../img/readme/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const b64 = (f) => readFileSync(new URL(`./fonts/${f}.woff2`, import.meta.url)).toString("base64");
const FONTS = [
  ["M", 500, "mono-500"],
  ["M", 700, "mono-700"],
  ["C", 700, "cond-700"],
  ["S", 400, "sans-400"],
]
  .map(([f, w, file]) => `@font-face{font-family:${f};font-weight:${w};src:url(data:font/woff2;base64,${b64(file)}) format("woff2")}`)
  .join("\n");

// The app's own tokens (apps/forge/ui/src/tokens.css).
const THEMES = {
  light: { paper: "#faf9f5", grid: "#eceae3", ink: "#1c1d1b", muted: "#545551", red: "#b3241b", wash: "#f7e4e2", dim: "#2a5a8a", amber: "#8a5300", rule: "#d6d3ca" },
  dark: { paper: "#1d1f1d", grid: "#2a2c29", ink: "#e6e6e1", muted: "#a9aaa5", red: "#ff6b5e", wash: "#3a1f1c", dim: "#7fb0e0", amber: "#f5b651", rule: "#3a3c38" },
};

const BASE = `
.m{font-family:M,ui-monospace,Menlo,Consolas,monospace;font-weight:500}
.mb{font-family:M,ui-monospace,Menlo,Consolas,monospace;font-weight:700}
.c{font-family:C,"Arial Narrow",Arial,sans-serif;font-weight:700}
.s{font-family:S,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:400}
.ln{fill:none;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

/** A timeline over one looping cycle. Every element's resting style is its final state, so a
 *  renderer without animation (or reduced motion) shows the finished drawing. */
function timeline(cycle, fadeAt) {
  const css = [];
  let n = 0;
  const p = (t) => `${((Math.min(t, cycle) / cycle) * 100).toFixed(3)}%`;
  const kf = (body, cls, extra = "") => {
    const k = `k${n++}`;
    css.push(`@keyframes ${k}{${body}}`);
    css.push(`.${k}{animation:${k} ${cycle}s linear infinite${extra}}`);
    return k;
  };
  const tl = {
    p,
    css,
    /** Stroke drawn from nothing between t0 and t1 (the element needs pathLength="1"). */
    draw: (t0, t1) => kf(`0%,${p(t0)}{stroke-dasharray:1;stroke-dashoffset:1}${p(t1)},100%{stroke-dasharray:1;stroke-dashoffset:0}`),
    /** Fades in over d seconds from t0. */
    show: (t0, d = 0.25) => kf(`0%,${p(t0)}{opacity:0}${p(t0 + d)},100%{opacity:1}`),
    /** Pops in from a larger scale. */
    pop: (t0, from = 0.6, d = 0.3) =>
      kf(`0%,${p(t0)}{opacity:0;transform:scale(${from})}${p(t0 + d * 0.7)}{opacity:1;transform:scale(1.04)}${p(t0 + d)},100%{opacity:1;transform:scale(1)}`),
    /** Grows along x from the left edge. */
    grow: (t0, t1, ease = "cubic-bezier(.2,.7,.2,1)") =>
      kf(`0%,${p(t0)}{transform:scaleX(0);animation-timing-function:${ease}}${p(t1)},100%{transform:scaleX(1)}`),
    /** A paper-coloured cover sliding off typed text, one character per step. */
    type: (t0, t1, chars) =>
      kf(`0%,${p(t0)}{opacity:1;transform:scaleX(1);animation-timing-function:steps(${chars},end)}${p(t1)}{opacity:1;transform:scaleX(0)}${p(t1 + 0.01)},100%{opacity:0;transform:scaleX(0)}`),
    caret: (t0, t1, w, chars) =>
      kf(`0%,${p(t0)}{opacity:0;transform:translateX(0)}${p(t0 + 0.01)}{opacity:1;transform:translateX(0);animation-timing-function:steps(${chars},end)}${p(t1)}{opacity:1;transform:translateX(${w}px)}${p(t1 + 0.5)},100%{opacity:0;transform:translateX(${w}px)}`),
    /** The rubber stamp: lands big and tilted, settles. */
    stamp: (t0, rot) =>
      kf(
        `0%,${p(t0)}{opacity:0;transform:rotate(${rot - 6}deg) scale(2.6)}${p(t0 + 0.16)}{opacity:1;transform:rotate(${rot}deg) scale(.9)}${p(t0 + 0.26)}{transform:rotate(${rot}deg) scale(1.03)}${p(t0 + 0.34)},100%{opacity:1;transform:rotate(${rot}deg) scale(1)}`,
      ),
    /** The sheet jolts when the stamp lands. */
    shake: (t0) =>
      kf(
        `0%,${p(t0)}{transform:translate(0,0)}${p(t0 + 0.04)}{transform:translate(2px,3px)}${p(t0 + 0.08)}{transform:translate(-2px,-1px)}${p(t0 + 0.12)}{transform:translate(1px,1px)}${p(t0 + 0.18)},100%{transform:translate(0,0)}`,
      ),
    /** Everything animated fades at the end of the cycle, then the drawing starts again. */
    loop: () => kf(`0%,${p(fadeAt)}{opacity:1}${p(fadeAt + 0.5)},100%{opacity:0}`),
  };
  return tl;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const doc = ({ w, h, title, desc, css, defs = "", body }) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
<style>
${FONTS}
${BASE}
${css}
</style>
<defs>${defs}</defs>
${body}
</svg>
`;

/** Mono text typed in: the text, a cover in the panel colour that slides off, and a caret. */
function typed(tl, { x, y, size, text, t0, t1, cls = "m", fill, cover, caretFill }) {
  const cw = size * 0.6;
  const w = Math.ceil(text.length * cw) + 4;
  const k = tl.type(t0, t1, text.length);
  const kc = tl.caret(t0, t1, w, text.length);
  return `<text class="${cls}" x="${x}" y="${y}" font-size="${size}" fill="${fill}" xml:space="preserve">${esc(text)}</text>
<rect class="${k}" style="transform-box:fill-box;transform-origin:right center" x="${x - 1}" y="${y - size}" width="${w + 4}" height="${size * 1.35}" fill="${cover}" opacity="0"/>
<rect class="${kc}" x="${x}" y="${y - size * 0.82}" width="${Math.max(2, size * 0.12)}" height="${size}" fill="${caretFill}" opacity="0"/>`;
}

function cloud(cx, cy, r, n, bulge) {
  let d = "";
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI - Math.PI / 2;
    const x = (cx + r * Math.cos(a)).toFixed(1);
    const y = (cy + r * Math.sin(a)).toFixed(1);
    d += i === 0 ? `M${x} ${y}` : ` A${bulge} ${bulge} 0 0 1 ${x} ${y}`;
  }
  return d;
}

const hatch = (t, id = "hatch") =>
  `<pattern id="${id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${t.wash}"/><line x1="0" y1="0" x2="0" y2="7" stroke="${t.red}" stroke-width="3"/></pattern>`;
const gridDef = (t) =>
  `<pattern id="grid" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="${t.grid}" stroke-width="1"/></pattern>
<pattern id="grid5" width="80" height="80" patternUnits="userSpaceOnUse"><path d="M80 0H0V80" fill="none" stroke="${t.rule}" stroke-width="1"/></pattern>`;

/** The stamp the panel puts on a refused change. */
function stamp(t, cls, { cx, cy, w = 210, h = 66, word = "REFUSED", sub, rot = -7 }) {
  return `<g class="${cls}" style="transform-box:fill-box;transform-origin:center;transform:rotate(${rot}deg)">
<rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="5" fill="${t.paper}" fill-opacity=".82" stroke="${t.red}" stroke-width="3.2"/>
<rect x="${cx - w / 2 + 5}" y="${cy - h / 2 + 5}" width="${w - 10}" height="${h - 10}" rx="3" fill="none" stroke="${t.red}" stroke-width="1.2"/>
<text class="c" x="${cx}" y="${cy + 6}" font-size="31" letter-spacing="4" text-anchor="middle" fill="${t.red}">${word}</text>
<text class="c" x="${cx}" y="${cy + 23}" font-size="10" letter-spacing="1.6" text-anchor="middle" fill="${t.red}">${esc(sub)}</text>
</g>`;
}

/** Drawing-sheet border with zone marks, like a real engineering drawing. */
function border(t, w, h, cols, rows) {
  let s = `<rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="${t.ink}" stroke-width="1.6"/>
<rect x="28" y="28" width="${w - 56}" height="${h - 56}" fill="none" stroke="${t.ink}" stroke-width=".8"/>`;
  const cw = (w - 56) / cols;
  for (let i = 0; i < cols; i++) {
    const x = 28 + cw * i;
    if (i) s += `<path d="M${x} 14V28M${x} ${h - 28}V${h - 14}" stroke="${t.ink}" stroke-width=".8"/>`;
    s += `<text class="c" x="${x + cw / 2}" y="25" font-size="10" text-anchor="middle" fill="${t.muted}">${i + 1}</text>`;
    s += `<text class="c" x="${x + cw / 2}" y="${h - 17}" font-size="10" text-anchor="middle" fill="${t.muted}">${i + 1}</text>`;
  }
  const rh = (h - 56) / rows;
  for (let i = 0; i < rows; i++) {
    const y = 28 + rh * i;
    if (i) s += `<path d="M14 ${y}H28M${w - 28} ${y}H${w - 14}" stroke="${t.ink}" stroke-width=".8"/>`;
    const L = String.fromCharCode(65 + i);
    s += `<text class="c" x="21" y="${y + rh / 2 + 4}" font-size="10" text-anchor="middle" fill="${t.muted}">${L}</text>`;
    s += `<text class="c" x="${w - 21}" y="${y + rh / 2 + 4}" font-size="10" text-anchor="middle" fill="${t.muted}">${L}</text>`;
  }
  return s;
}

/* ───────────────────────────── hero ───────────────────────────── */
function hero(t) {
  const W = 1280;
  const H = 660;
  const tl = timeline(16, 15);
  const L = tl.loop();
  const P = (path, cls, color = t.ink, sw = 2.4) => `<path class="ln ${cls}" pathLength="1" d="${path}" stroke="${color}" stroke-width="${sw}"/>`;

  // Pressure path geometry (P-101 → E-101 → PSV-101).
  const pump = "M212 300A32 32 0 1 1 148 300A32 32 0 1 1 212 300M180 268H224V284H208M162 327L152 344H208L198 327";
  const pipe1 = "M224 276H330V300H516";
  const exch = "M600 300A40 40 0 1 1 520 300A40 40 0 1 1 600 300M530 300H540L549 282L560 318L571 282L580 300H590";
  const pipe2 = "M600 300H896";
  const psv = "M900 286V314L932 300ZM932 300L964 286V314ZM932 300V286L942 280L922 272L942 264L922 256L932 250M932 300V318";
  const tagline = "The engineering check every plant change has to pass before Jira lets it through.";
  const calc = [
    "H0 = 95.000 m × (260 mm / 240 mm)² = 111.493 m",
    "rho·g·H0 = 850 kg/m3 × 9.81 m/s2 × 111.493 m = 9.2968 bar",
    "p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg",
    "E-101 design pressure 10.0000 barg: 10.7968 barg >= limit: EXCEEDED",
  ];
  const red = 9.7;
  const tStamp = 10.6;

  const css = [];
  const body = `
<rect width="${W}" height="${H}" rx="14" fill="${t.paper}"/>
<g class="${tl.shake(tStamp + 0.12)}">
${border(t, W, H, 8, 4)}
<text class="c" x="60" y="62" font-size="12.5" letter-spacing="2.4" fill="${t.muted}">FORGE APP FOR JIRA · MANAGEMENT OF CHANGE · PROCESS SAFETY</text>
<text class="c" x="57" y="120" font-size="62" letter-spacing="7" fill="${t.ink}">MARGIN</text>
<g class="${L}">${typed(tl, { x: 62, y: 152, size: 17, text: tagline, t0: 0.3, t1: 3.3, fill: t.ink, cover: t.paper, caretFill: t.red })}</g>

<g transform="translate(902 52)">
  <rect width="318" height="30" fill="none" stroke="${t.ink}" stroke-width="1.2"/>
  <path d="M106 0V30M212 0V30" stroke="${t.ink}" stroke-width="1"/>
  <g class="${L}"><rect class="${tl.show(tStamp + 0.1, 0.12)}" x="212" width="106" height="30" fill="${t.red}"/></g>
  <text class="c" x="53" y="20" font-size="12" letter-spacing="1.6" text-anchor="middle" fill="${t.muted}">WITHIN</text>
  <text class="c" x="159" y="20" font-size="12" letter-spacing="1.6" text-anchor="middle" fill="${t.muted}">REVIEW</text>
  <text class="c" x="265" y="20" font-size="12" letter-spacing="1.6" text-anchor="middle" fill="${t.muted}">BLOCKED</text>
  <g class="${L}"><text class="c ${tl.show(tStamp + 0.1, 0.12)}" x="265" y="20" font-size="12" letter-spacing="1.6" text-anchor="middle" fill="${t.paper}">BLOCKED</text></g>
</g>

<rect x="60" y="174" width="1160" height="250" fill="url(#grid)"/>
<rect x="60" y="174" width="1160" height="250" fill="url(#grid5)"/>
<rect x="60" y="174" width="1160" height="250" fill="none" stroke="${t.ink}" stroke-width="1.2"/>
<rect x="60" y="174" width="1160" height="24" fill="${t.paper}" stroke="${t.ink}" stroke-width="1.2"/>
<text class="c" x="70" y="191" font-size="12" letter-spacing="1.4" fill="${t.ink}">PRESSURE PATH FROM P-101 AT SHUTOFF · MOC-23 · IMPELLER 240 mm → 260 mm</text>
<text class="m" x="1210" y="191" font-size="12" text-anchor="end" fill="${t.muted}">REV 1</text>

<g class="${L}">
  ${P(pump, tl.draw(0.6, 1.6))}
  ${P(pipe1, tl.draw(1.6, 2.6))}
  <path class="${tl.show(2.5, 0.1)}" d="M516 300L504 294V306Z" fill="${t.ink}"/>
  ${P(exch, tl.draw(2.5, 3.3))}
  ${P(pipe2, tl.draw(3.3, 4.1))}
  <path class="${tl.show(4.0, 0.1)}" d="M898 300L886 294V306Z" fill="${t.ink}"/>
  ${P(psv, tl.draw(4.0, 4.7), t.ink, 2.2)}

  <g class="${tl.show(red, 0.35)}">
    ${P(pump, "", t.red)} ${P(pipe1, "", t.red)} ${P(exch, "", t.red)} ${P(pipe2, "", t.red)} ${P(psv, "", t.red, 2.2)}
    <path d="M516 300L504 294V306ZM898 300L886 294V306Z" fill="${t.red}"/>
    <path class="ln" d="M224 276H330V300H516M600 300H886" stroke="${t.paper}" stroke-width="1.6" stroke-dasharray="5 13" style="animation:flow .7s linear infinite"/>
  </g>
  ${P(cloud(560, 300, 60, 13, 17), tl.draw(red + 0.1, red + 0.9), t.red, 2)}

  <g class="m" font-size="16" text-anchor="middle">
    <text class="mb ${tl.show(1.5)}" x="180" y="378" fill="${t.ink}">P-101</text>
    <text class="mb ${tl.show(3.2)}" x="560" y="378" fill="${t.ink}">E-101</text>
    <text class="mb ${tl.show(4.6)}" x="932" y="378" fill="${t.ink}">PSV-101</text>
  </g>
  <g class="m" font-size="13" letter-spacing="1.2" text-anchor="middle" fill="${t.red}">
    <text class="${tl.show(red + 0.1)}" x="180" y="398">BLOCK</text>
    <text class="${tl.show(red + 0.2)}" x="560" y="398">EXCEEDED</text>
    <text class="${tl.show(red + 0.3)}" x="932" y="398">BASIS INVALID</text>
  </g>
  <g class="${tl.pop(4.8)}" style="transform-box:fill-box;transform-origin:left bottom">
    <path d="M588 256L612 236" stroke="${t.dim}" stroke-width="1.4"/>
    <rect x="612" y="214" width="124" height="30" rx="3" fill="${t.paper}" stroke="${t.dim}" stroke-width="1.4"/>
    <text class="m" x="674" y="235" font-size="18" text-anchor="middle" fill="${t.dim}">10.80 barg</text>
  </g>
  <g class="s ${tl.show(5.2, 0.5)}" font-size="13" fill="${t.muted}">
    <text x="1012" y="226" class="c" font-size="11" letter-spacing="1.4">NOTES</text>
    <text x="1012" y="246">1. Shutoff head by the affinity</text>
    <text x="1026" y="263">law: an estimate.</text>
    <text x="1012" y="283">2. PSV-101's relief basis lists</text>
    <text x="1026" y="300">no blocked outlet from P-101.</text>
  </g>
</g>

<text class="c" x="60" y="458" font-size="12" letter-spacing="1.6" fill="${t.muted}">CALCULATION · C2-1.4.1 · EVERY STEP PRINTED IN THE PANEL</text>
<path d="M60 466H700" stroke="${t.ink}" stroke-width="1.2"/>
<g class="${L}">
${calc
  .map((line, i) => {
    const starts = [5.0, 6.1, 7.4, 8.4];
    const ends = [6.0, 7.3, 8.3, 9.6];
    return typed(tl, { x: 62, y: 494 + i * 30, size: 15, text: line, t0: starts[i], t1: ends[i], cls: i === 3 ? "mb" : "m", fill: i === 3 ? t.red : t.ink, cover: t.paper, caretFill: t.red });
  })
  .join("\n")}
</g>

<text class="c" x="740" y="458" font-size="12" letter-spacing="1.6" fill="${t.muted}">PUMP SHUTOFF PRESSURE vs E-101 DESIGN PRESSURE (C2)</text>
<path d="M740 466H1220" stroke="${t.ink}" stroke-width="1.2"/>
<rect x="744" y="492" width="400" height="18" fill="${t.grid}"/>
<g class="${L}">
  <rect class="${tl.grow(7.4, 8.4)}" style="transform-box:fill-box;transform-origin:left center" x="744" y="492" width="400" height="18" fill="${t.ink}"/>
  <rect class="${tl.grow(9.6, 10.0, "ease-out")}" style="transform-box:fill-box;transform-origin:left center" x="1144" y="492" width="32" height="18" fill="url(#hatch)" stroke="${t.red}" stroke-width="1.4"/>
  <text class="m ${tl.show(9.9)}" x="744" y="536" font-size="14" fill="${t.red}">over by 0.80 barg on an estimate</text>
  <text class="mb ${tl.show(9.9)}" x="1216" y="537" font-size="19" text-anchor="end" fill="${t.red}">10.80 barg</text>
</g>
<path d="M1144 482V520" stroke="${t.ink}" stroke-width="2.4"/>
<text class="m" x="1144" y="478" font-size="12" text-anchor="middle" fill="${t.muted}">limit 10.00</text>
<text class="m" x="744" y="484" font-size="12" fill="${t.muted}">0 barg</text>

<g transform="translate(740 556)" font-size="10">
  <rect width="480" height="62" fill="none" stroke="${t.ink}" stroke-width="1.2"/>
  <path d="M0 31H480M150 0V62M330 0V62" stroke="${t.ink}" stroke-width=".8"/>
  <g class="c" letter-spacing="1.2" fill="${t.muted}">
    <text x="8" y="12">TITLE</text><text x="158" y="12">CHECKED BY</text><text x="338" y="12">VERDICT</text>
    <text x="8" y="43">PROJECT</text><text x="158" y="43">FORMULAS</text><text x="338" y="43">LANGUAGE MODELS</text>
  </g>
  <g class="m" font-size="12.5" fill="${t.ink}">
    <text x="8" y="26">MARGIN</text><text x="158" y="26">the engine, pure</text><text x="338" y="26" fill="${t.red}">BLOCK</text>
    <text x="8" y="57">Plant Changes</text><text x="158" y="57">C1-1.1.0 · C2-1.4.1</text><text x="338" y="57">none in the check</text>
  </g>
</g>

<g class="${L}">${stamp(t, tl.stamp(tStamp, -7), { cx: 1106, cy: 360, sub: "PUMP SHUTOFF PRESSURE" })}</g>
</g>`;
  css.push(...tl.css, "@keyframes flow{to{stroke-dashoffset:-18}}");
  return doc({
    w: W,
    h: H,
    title: "Margin: the engineering check every plant change has to pass before Jira lets it through",
    desc: "An engineering drawing draws itself: pump P-101 feeds exchanger E-101 and relief valve PSV-101. With a 260 mm impeller, H0 = 95 m x (260/240)^2 = 111.493 m; rho g H0 = 9.2968 bar; p_max = 1.5 + 9.2968 = 10.7968 barg, at or above E-101's design pressure of 10.00 barg. The path turns red, a revision cloud circles E-101, the gauge overshoots the limit and a REFUSED stamp lands: Jira refuses Approve.",
    css: css.join("\n"),
    defs: gridDef(t) + hatch(t),
    body,
  });
}

/* ──────────────────────── two changes together (B7) ──────────────────────── */
function together(t) {
  const W = 1280;
  const H = 520;
  const tl = timeline(15, 14);
  const L = tl.loop();
  const card = (x, key, state, title, value, pct, t0) => {
    const g0 = t0 + 0.9;
    return `<g class="${tl.show(t0, 0.4)}">
  <rect x="${x}" y="112" width="540" height="150" fill="${t.paper}" stroke="${t.ink}" stroke-width="1.2"/>
  <rect x="${x}" y="112" width="5" height="150" fill="${t.amber}"/>
  <text class="mb" x="${x + 22}" y="142" font-size="15" fill="${t.ink}">${key}</text>
  <text class="c" x="${x + 518}" y="142" font-size="12" letter-spacing="1.4" text-anchor="end" fill="${t.muted}">${state}</text>
  <text class="s" x="${x + 22}" y="172" font-size="18" fill="${t.ink}">${esc(title)}</text>
  <rect x="${x + 22}" y="196" width="440" height="14" fill="${t.grid}"/>
  <rect class="${tl.grow(g0, g0 + 1.1)}" style="transform-box:fill-box;transform-origin:left center" x="${x + 22}" y="196" width="${(440 * pct) / 100}" height="14" fill="${t.ink}"/>
  <path d="M${x + 462} 188V218" stroke="${t.ink}" stroke-width="2"/>
  <text class="m" x="${x + 22}" y="242" font-size="14" fill="${t.muted}">${value} barg of 10.00 · ${pct.toFixed(1)}% of limit</text>
  <text class="c ${tl.show(g0 + 1.1)}" x="${x + 518}" y="242" font-size="12" letter-spacing="1.4" text-anchor="end" fill="${t.amber}">ALONE: MOC REVIEW</text>
</g>`;
  };
  const sum = "p_max = 1.9000 barg + 850 kg/m3 × 9.81 m/s2 × 100.000 m = 10.2385 barg >= 10.00";
  const tStamp = 8.0;
  const body = `
<rect width="${W}" height="${H}" rx="14" fill="${t.paper}"/>
<g class="${tl.shake(tStamp + 0.12)}">
<text class="c" x="60" y="56" font-size="12.5" letter-spacing="2.4" fill="${t.muted}">B7 · CHANGES TOGETHER · P-101 → E-101, DESIGN PRESSURE 10.00 barg</text>
<text class="c" x="58" y="92" font-size="32" letter-spacing="1" fill="${t.ink}">Each change holds alone. Together, Jira refuses the second.</text>
<g class="${L}">
${card(60, "MOC-26 · APPROVED", "IN FORCE", "P-101: 260 mm impeller, vendor curve attached", "9.84", 98.4, 0.3)}
${card(680, "MOC-33 · ASKING TO APPROVE", "THIS CHANGE", "P-101: raise suction pressure 1.5 → 1.9 barg", "9.82", 98.2, 0.9)}
<g class="${tl.pop(3.4, 0.3)}" style="transform-box:fill-box;transform-origin:center">
  <circle cx="640" cy="187" r="17" fill="${t.paper}" stroke="${t.ink}" stroke-width="1.6"/>
  <path d="M640 179V195M632 187H648" stroke="${t.ink}" stroke-width="2.4"/>
</g>
<path class="ln ${tl.draw(3.6, 4.3)}" pathLength="1" d="M330 262V296H950V262M640 296V318" stroke="${t.ink}" stroke-width="1.6"/>
<g class="${tl.show(4.2, 0.3)}">
  <rect x="60" y="318" width="1160" height="166" fill="url(#grid)" stroke="${t.ink}" stroke-width="1.2"/>
  <text class="c" x="78" y="344" font-size="12" letter-spacing="1.6" fill="${t.ink}">BOTH IN FORCE ON THE SAME PRESSURE PATH: C2, C3, C5 AND C6 RUN AGAIN</text>
</g>
${typed(tl, { x: 78, y: 376, size: 16, text: sum, t0: 4.5, t1: 6.6, fill: t.ink, cover: t.paper, caretFill: t.red })}
<rect class="${tl.show(4.2, 0.3)}" x="78" y="400" width="1000" height="22" fill="${t.grid}"/>
<path class="${tl.show(4.2, 0.3)}" d="M1078 392V430" stroke="${t.ink}" stroke-width="2.4"/>
<rect class="${tl.grow(5.4, 6.8)}" style="transform-box:fill-box;transform-origin:left center" x="78" y="400" width="1000" height="22" fill="${t.ink}"/>
<rect class="${tl.grow(6.8, 7.3, "ease-out")}" style="transform-box:fill-box;transform-origin:left center" x="1078" y="400" width="24" height="22" fill="url(#hatch)" stroke="${t.red}" stroke-width="1.4"/>
<text class="m ${tl.show(7.2)}" x="78" y="458" font-size="15" fill="${t.red}">10.24 barg of 10.00 · 102.4% of limit · over by 0.24 barg</text>
<text class="m ${tl.show(7.4)}" x="78" y="476" font-size="13" fill="${t.muted}">Approve on MOC-33: refused, naming MOC-26. In the other order, the impeller is the one refused.</text>
</g>
<g class="${L}">${stamp(t, tl.stamp(tStamp, -6), { cx: 1090, cy: 456, w: 236, rot: -6, sub: "TOGETHER WITH APPROVED CHANGES" })}</g>
</g>`;
  return doc({
    w: W,
    h: H,
    title: "B7: two changes that only fail together",
    desc: "MOC-26 (approved): a 260 mm impeller on its vendor curve reaches 9.84 barg, 98.4% of E-101's 10.00 barg. MOC-33: raising P-101's suction from 1.5 to 1.9 barg reaches 9.82 barg, 98.2%. Each alone goes to MOC review. With both in force, 1.9 + 850 x 9.81 x 100 m = 10.2385 barg, at or above 10.00: Approve on MOC-33 is refused, naming MOC-26.",
    css: tl.css.join("\n") + "\n@keyframes flow{to{stroke-dashoffset:-18}}",
    defs: gridDef(t) + hatch(t),
    body,
  });
}

/* ─────────────────────────── the numbers (odometer) ─────────────────────────── */
function numbers(t) {
  const W = 1280;
  const H = 236;
  const css = [];
  let n = 0;
  const LH = 62;
  /** A number whose digits roll into place like a mechanical counter, then stay. */
  const odo = (x, y, str, size, fill, cls, delay) => {
    let out = "";
    let cx = x;
    const cw = size * 0.6;
    const clip = `clip${n}`;
    out += `<clipPath id="${clip}"><rect x="${x - 2}" y="${y - size * 0.76}" width="${str.length * cw + 4}" height="${size * 0.82}"/></clipPath><g clip-path="url(#${clip})">`;
    [...str].forEach((ch, i) => {
      if (/\d/.test(ch)) {
        const d = Number(ch);
        const spins = 1 + (i % 2);
        const steps = 10 * spins + d;
        const k = `r${n++}`;
        css.push(`@keyframes ${k}{from{transform:translateY(0)}to{transform:translateY(${-steps * LH}px)}}`);
        css.push(`.${k}{transform:translateY(${-steps * LH}px);animation:${k} ${1.6 + i * 0.25}s cubic-bezier(.15,.75,.25,1) ${delay}s both}`);
        let col = "";
        for (let s = 0; s <= steps; s++) col += `<text x="${cx}" y="${y + s * LH}">${s % 10}</text>`;
        out += `<g class="${k}">${col}</g>`;
      } else out += `<text x="${cx}" y="${y}">${esc(ch)}</text>`;
      cx += cw;
    });
    n++;
    return `<g class="${cls}" font-size="${size}" fill="${fill}">${out}</g></g>`;
  };
  const cell = (i, label, big, bigFill, small, lines) => {
    const x = 40 + i * 305;
    return `<g>
  <rect x="${x}" y="20" width="290" height="196" rx="4" fill="${t.paper}" stroke="${t.ink}" stroke-width="1.2"/>
  <text class="c" x="${x + 18}" y="48" font-size="12" letter-spacing="1.8" fill="${t.muted}">${label}</text>
  <path d="M${x + 18} 58H${x + 272}" stroke="${t.rule}"/>
  ${odo(x + 18, 120, big, 52, bigFill, "mb", 0.3 + i * 0.25)}
  ${small ? `<text class="m" x="${x + 18 + big.length * 31.2 + 8}" y="120" font-size="18" fill="${t.muted}">${small}</text>` : ""}
  ${lines.map((l, j) => `<text class="s" x="${x + 18}" y="${158 + j * 20}" font-size="14.5" fill="${t.ink}">${esc(l)}</text>`).join("")}
</g>`;
  };
  const body = `
${cell(0, "RED TEAM · npm run redteam", "0/120", t.ink, "", ["attacks got past the gate:", "injection, forged verdicts, unit", "tricks, lookalike Unicode tags"])}
${cell(1, "BENCHMARK · 42 PRE-REGISTERED", "1", t.ink, "vs 16 and 14", ["false approvals of 17 unsafe", "changes: Margin, a status-only", "gate, a checklist gate"])}
${cell(2, "TESTS · CI ON EVERY PR", "1,848", t.ink, "", ["415 engine · 1,060 Forge app", "373 independent Python verifier", "3,000 random cases per check"])}
${cell(3, "DEMO PLANT · 40 CHANGES", "16/40", t.red, "", ["refused at Approve: 9 BLOCK,", "7 NEEDS_DATA; 16 to MOC review,", "8 pass (invented data)"])}`;
  return doc({
    w: W,
    h: H,
    title: "Margin, measured",
    desc: "Red team: 0 of 120 attacks got past. Benchmark, 42 pre-registered cases: false approvals of 17 unsafe changes, 1 for Margin, 16 for a status-only gate, 14 for a checklist gate. Tests: 415 engine, 1,060 Forge app, 373 Python verifier. Demo plant: 16 of 40 invented changes refused at Approve (9 BLOCK, 7 NEEDS_DATA), 16 to MOC review, 8 pass.",
    css: css.join("\n"),
    body,
  });
}

/* ───────────────────────────── terminal ───────────────────────────── */
function terminal() {
  const W = 1280;
  const H = 392;
  const tl = timeline(13, 12);
  const L = tl.loop();
  const bg = "#121412";
  const fg = "#e6e6e1";
  const dim = "#8b8d87";
  const ok = "#8fd18f";
  const amber = "#f5b651";
  const rows = [
    ["injection", 21],
    ["forged", 11],
    ["names-units", 25],
    ["keys", 19],
    ["expiry-text", 9],
    ["concurrency", 9],
    ["compounding", 14],
    ["unicode", 12],
  ];
  const y0 = 128;
  const out = rows
    .map(
      ([cat, k], i) =>
        `<text class="m ${tl.show(2.4 + i * 0.14, 0.05)}" x="60" y="${y0 + 26 + i * 24}" font-size="16" xml:space="preserve"><tspan fill="${amber}">  ${cat.padEnd(13)}</tspan><tspan fill="${fg}">${String(k).padStart(2)} attacks, </tspan><tspan fill="${ok}">0 got past</tspan></text>`,
    )
    .join("\n");
  const body = `
<rect width="${W}" height="${H}" rx="12" fill="${bg}"/>
<rect width="${W}" height="36" rx="12" fill="#1d201d"/><rect y="24" width="${W}" height="12" fill="#1d201d"/>
<circle cx="26" cy="18" r="6" fill="#ff5f57"/><circle cx="46" cy="18" r="6" fill="#febc2e"/><circle cx="66" cy="18" r="6" fill="#28c840"/>
<text class="m" x="640" y="23" font-size="13" text-anchor="middle" fill="${dim}">margin — the red team runs the real validators against an in-memory Jira</text>
<g class="${L}">
<text class="m" x="40" y="76" font-size="16" fill="${ok}">$</text>
${typed(tl, { x: 60, y: 76, size: 16, text: "npm run redteam", t0: 0.4, t1: 1.6, fill: fg, cover: bg, caretFill: fg })}
<text class="m ${tl.show(2.0, 0.05)}" x="60" y="${y0 - 2}" font-size="16" fill="${fg}">Red team: 120 attacks across 8 categories, <tspan fill="${ok}" class="mb">0 got past</tspan></text>
${out}
<text class="m ${tl.show(3.8, 0.05)}" x="60" y="${y0 + 228}" font-size="16" fill="${fg}"><tspan fill="${ok}">✓</tspan> redteam/redteam.test.ts <tspan fill="${dim}">(121 tests)</tspan>   <tspan fill="${dim}">Tests</tspan> <tspan fill="${ok}" class="mb">121 passed</tspan> <tspan fill="${dim}">(121)</tspan></text>
<rect class="${tl.show(4.0, 0.05)}" x="60" y="${y0 + 244}" width="9" height="16" fill="${fg}" style="animation:blink 1s step-end infinite"/>
</g>`;
  return doc({
    w: W,
    h: H,
    title: "npm run redteam: 120 attacks across 8 categories, 0 got past",
    desc: "Terminal output of npm run redteam: injection 21 attacks, forged 11, names-units 25, keys 19, expiry-text 9, concurrency 9, compounding 14, unicode 12; 0 got past in each. 121 tests passed.",
    css: tl.css.join("\n") + "\n@keyframes blink{50%{opacity:0}}",
    body,
  });
}

for (const [name, t] of Object.entries(THEMES)) {
  writeFileSync(`${OUT}hero-${name}.svg`, hero(t));
  writeFileSync(`${OUT}together-${name}.svg`, together(t));
  writeFileSync(`${OUT}numbers-${name}.svg`, numbers(t));
}
writeFileSync(`${OUT}redteam.svg`, terminal());
console.log("wrote", OUT);
