# Custom UI for Margin: design

Status: proposed, 2026-12-12. Mockup (private, owners only): the "Mockup" page of the Margin UI canvas.

## Intent

Margin's job is one sentence: Jira refuses a plant change that breaks a design limit, and shows the arithmetic.
Today the four screens use Forge UI Kit, so they look like every other Atlassian app and can't show the idea itself:
pressure travelling from a pump down a line, past an exchanger's design limit, and the approval being refused.

This rewrite replaces the four screens with our own React front end (Forge Custom UI). It makes the core idea
visible in the first two seconds and keeps every current feature. The backend, the engine, the resolvers,
the workflow validators and the agent tools don't change.

Who reads these screens: process engineers, approvers and MOC coordinators. Most aren't software people, and many
will see Margin for the first time on a refused approval. They must be able to read "10.80 against 10.00, refused, here
is what to do" without training.

## Goals

1. **Panel (issue panel and issue context):** the verdict is understood at a glance. A drawing of the pressure path,
   with the governing value dimensioned against its limit, carries the verdict. The arithmetic is one step away.
2. **Every feature kept:**
   - change form;
   - re-check;
   - write MOC package;
   - history with replay;
   - equipment history and graph;
   - B7 "together with approved changes";
   - notices, warnings and errors;
   - the sample install controls;
   - register check, import, export and history;
   - the explorer list, filters and plant map.
3. **One visual language across all screens:**
   - control-room discipline: neutral greys, and colour only for deviation;
   - engineering-drawing grammar: a sheet, dimension lines, a revision cloud, a stamp, a revision table.
4. **Usable by non-experts:** a plain sentence first and the numbers second. Every state has text, not just colour.
   Every action is a labelled button.

## Non-goals

- No engine, check or manifest-scope changes, and no change to an existing resolver field.
  - Three **additive, read-only** resolver fields are allowed, each in its own small PR that lands before the screen
    that uses it (see "Data the screens need").
  - Nothing else in the backend changes.
- No new checks, numbers, verdict logic or verdict wording. Sentences come from the backend (`headline`, `nextStep`,
  `refusalLead`, notices). The UI only lays them out.
- No restyling of Jira itself, Jira's own transition-refused flag, or the Rovo chat.

## Anti-goals

These would make it a failure even if it works:
- Any number on screen that the backend didn't return, or a value that is shown as measured when it is an estimate.
- Decoration that lowers legibility: glass or blur, gradients, glow, dark "SCADA" navy, rainbow status colours,
  isometric 3D, donut charts.
- Animation that delays reading. The final state must be readable at once with reduced motion, by a screen reader,
  and on a cached reload.
- Egress. No `permissions.external`, no CDN fonts, no analytics. The app must stay eligible for Runs on Atlassian.
- A style-src CSP exception. No `permissions.content.styles` and no injected `<style>` tags (see Constraints).

## Constraints

- **Forge Custom UI:** each module's `resource` points at a built folder containing `index.html`. `render: native` is
  dropped for the four UI modules. Data comes from the existing resolvers through `@forge/bridge` `invoke`, and links
  open through `router`.
- **CSP:** Forge's default CSP blocks inline `<style>` and `style=""` attributes in HTML.
  - Styling lives in bundled CSS files.
  - Dynamic values (positions, widths, animation progress) are set through React `style` objects, which apply
    through the CSSOM and are allowed.
  - No CSS-in-JS library that injects style tags.
  - This must be proved by the first dev deploy (Foundation, step 5) before any screen work merges.
- **Fonts:** IBM Plex Sans, IBM Plex Sans Condensed and IBM Plex Mono (SIL Open Font License), as `.woff2` subsets
  in the bundle, with the licence file alongside.
- **Size:** the issue panel auto-resizes when `viewportSize` is omitted. It is about 400 px wide in the issue context;
  design for 360–480 px. Full pages: 960–1440 px.
- **Bundle:** under 400 kB gzipped per entry, no runtime dependencies beyond React 18 and `@forge/bridge`.
- **Theme:** light first. Jira dark mode must stay legible:
  - read `view.theme` and swap the token set;
  - in dark mode the sheet is `#1D1F1D`, the ink `#E6E6E1` and the red `#FF6B5E`;
  - the full dark polish is a stretch goal.
- **Accessibility:**
  - WCAG 2.2 AA contrast (4.5:1 text, 3:1 marks);
  - every status in text plus shape plus colour;
  - keyboard reachable, with visible focus and 44 px targets;
  - `prefers-reduced-motion` honoured;
  - SVGs get `role="img"` and an `aria-label` that states the numbers.
- **Tests:** CI stays green.
  - Nine test files read UI Kit source text: `panel-layout`, `explorer-layout`, `register-page`, `history-groups`,
    `incident-empty`, `magnitude`, `proposal`, `register-csv` and `register-hints`.
  - Each is rewritten against the new components in the PR that replaces its screen (Vitest + Testing Library,
    jsdom).
  - Pure-helper tests stay as they are.

## Data the screens need

These are the additive resolver fields, each a separate PR with tests. They are read-only and computed from what the
resolver already loads.

1. **`getExplorer` rows** gain `map` (the same `PlantMap` that `getPanel` builds for that change, or null) and
   `governing` (that change's governing `LimitLine`, or null).
   - This drives the explorer's LimitBar column and the row's path drawing.
2. **`registerCheck`** gains `valueDiff`, a list of `{tag, field, was, now, unit}`, so the diff table can show was/now.
   **`registerStatus`** gains `counts` (`items`, `values`, `byKind`).
   - The existing tag lists and the deliberately stripped `currentHash` stay as they are.
   - A hash is shown only when `state.hash` exists (an SQL install).
3. **B7 is not split per change.** The backend returns one joint `LimitLine` plus arithmetic. The UI shows the joint
   value against the limit, the changes in force listed by key, and the arithmetic lines.
   - Contributions per change are not derived on screen.

If a field isn't merged by the time its screen is ready, the screen drops that element. It never fakes it.

## Approaches considered

1. **Full Custom UI (chosen).** All four screens become our own React. Every detail of the mockup is possible.
   Cost: the largest rewrite, the source-text tests are redone, and one early deploy is needed to prove CSP and fonts.
2. **UI Kit shell with Custom UI frames.** Keep the UI Kit screens and embed only the drawing and gauges as frames.
   Lower risk, but the page around the frames stays stock Atlassian, and frame sizing inside UI Kit is fiddly.
3. **Custom UI panel only.** The panel is rewritten and the explorer and register stay UI Kit. This is the fallback if
   time runs short; the build order below makes it free to fall back to.

## Visual system

### Tokens (`ui/src/tokens.css`)

| Token | Light | Use |
|---|---|---|
| `--ground` | `#E6E6E3` | page and diagram ground |
| `--surface` | `#F2F2EF` | panels |
| `--sheet` | `#FAF9F5` | drawing sheet, tables |
| `--grid` | `#ECEAE3` | 12 px drawing grid |
| `--hair` | `#C4C4BF` | hairlines |
| `--ink` | `#1C1D1B` | text, strokes |
| `--muted` | `#545551` | secondary text |
| `--dim` | `#2A5A8A` | dimension lines, callouts, links |
| `--red` | `#B3241B` | BLOCK, overshoot, refused |
| `--red-wash` | `#F7E4E2` | refused rows and banners |
| `--amber` | `#F5A524` + text `#8A5300` | NEEDS_MOC |
| `--teal` | `#0B6585` | NEEDS_DATA |

- PASS uses ink, never green. Normal is quiet.
- Type: Plex Sans 15/1.45 for body; Plex Sans Condensed 600 for labels, which are uppercase with +0.06em tracking;
  Plex Mono, tabular, for every number.

### Status coding

Every status uses text, a shape and a colour together:

| Status | Shape | Colour |
|---|---|---|
| BLOCK | solid square | red |
| NEEDS_DATA | diamond | teal |
| NEEDS_MOC | triangle | amber |
| PASS | outlined check | ink |

### Components (`ui/src/parts/`)

- **Annunciator:** three cells (Within / Review / Blocked). Only the active cell lights.
- **Sheet:** a drawing frame with the 12 px grid, a title strip and a revision mark.
- **PathDrawing:**
  - draws the `map` the panel already gets (`PlantMap`: nodes pump, exchanger, vessel, psv and line) in P&ID
    symbols;
  - keeps `plantMap.ts`'s layout, which is a fan-out in columns 0/1/2: the changed item, the items it feeds, and
    their relief valves;
  - keeps today's per-node input buttons;
  - the governing node gets a red revision cloud when refused;
  - a callout flag carries the governing value;
  - `map` exists only for C2 and C6 paths. When it's null, the Sheet shows the DimensionStrip and Workings without
    a drawing.
- **Governing limit:** the first `LimitLine` with `exceeded`. Failing that, the one with the least headroom. Failing
  that (NEEDS_DATA with no limits, C4 clock, INPUT), there is no DimensionStrip, and the Sheet shows the backend's
  `nextStep` as the main line.
- **DimensionStrip:**
  - the governing value against its limit;
  - the scale and every state come from `gauge.ts` as it is today: 0 to the limit, or 0 to the value when over;
  - its states include NOT CONFIRMED, WITHIN · ESTIMATE, and RELIEF CARRIES IT, which is over the limit but not red;
  - a dimension line between the value and limit witness lines reads "N to spare" or "+N over", using gauge's
    numbers;
  - a hatched band appears only for a red overshoot.
- **Workings:** the governing check's `CheckLine.arithmetic` lines, revealed in order, the last one red when refused.
  "Show the maths" opens today's full `Maths` detail: formula, inputs with sources, results and citations.
- **Stamp:** the verdict word plus the governing check's name from `CHECK_NAMES`, for example REFUSED / SHUTOFF
  PRESSURE. No reason text is made up.
  - BLOCK → REFUSED (red);
  - NEEDS_MOC → MOC REVIEW (amber text, ink border);
  - NEEDS_DATA → DATA NEEDED (teal);
  - PASS → no stamp; "Every limit checked holds" in ink.
- **LimitBar:** an ISA-style analog bar with a limit tick, a pointer and the hatched overshoot.
  One per check in "Every limit checked".
- **ApproveRow:** a lock icon plus what Jira will do and why, in one sentence.
- **RevisionTable:** history as drawing revisions, newest first, each with Replay.
- **StackUp:** B7. The joint value against the limit, the work items in force as chips, and the joint arithmetic.
- **Button:** primary (ink fill), secondary (outline) and text. There are no other button styles.

### Motion

- Motion plays only when a verdict appears for the first time in this view, or on Re-check, and lasts 2.4 s at most:
  1. the path inks in (0–0.8 s);
  2. the front travels and the value counts up (0.6–1.6 s);
  3. the cloud and the red overshoot appear (1.6–2.0 s);
  4. the stamp lands (2.0–2.4 s).
- Everything else renders final at once.
- Reduced motion, a reload with the same verdict, and screen readers all get the final state only.

## Screens

### Issue panel and issue context: one component, `mode`

The order is fixed: the verdict before the evidence, and the evidence before the actions.

1. **Header:** "Margin · change check", the work item key and change type, and a one-line title of the change.
2. **Annunciator.**
3. **Plain sentence:** the backend's `headline`, then its `nextStep` as "Next: …".
   - Notices (clock, approval on older plant data) sit directly under them.
   - Today's "What do these numbers mean?" help stays, one click away.
4. **Sheet:** PathDrawing, DimensionStrip, then Workings and Stamp side by side.
   - In `context` mode, Workings is folded behind "Show the maths".
5. **Every limit checked:** a LimitBar per check, governing check first.
6. **ApproveRow.**
7. **Actions:** Change the proposal (opens the ChangeForm inline), Re-check and Write MOC package.
8. **Revisions:** the RevisionTable, with Replay answers shown inline.
9. **Equipment history:** incidents, earlier changes and the graph items, as now. Collapsed by default in `context`.
10. **B7:** when an approved change is in force on the same equipment, the StackUp replaces the DimensionStrip, and the
    sentence names the other work item.

**ChangeForm.** The same fields, validation and warnings as today (units, the ten-times check, the gauge-or-absolute
hint), laid out as a datasheet: label, input, unit, source. A changed value shows the old value struck through beside
the new one.

After a save, today's before/after line (`savedNote`) shows under the form.

**States and behaviour kept from today:**
- Loading shows the sheet outline with "Checking…", not a spinner.
- Errors use the existing plain-error text, with a Retry button.
- **"No plant change recorded"** with Propose a change.
- **"An incident, not a change":** uses `requestJira` for the issue type and summary, and offers "Record a change
  here anyway".
- The panel reloads automatically on `JIRA_ISSUE_CHANGED`.
- History is grouped into runs, with a show-all toggle and the maths per entry.
- The MOC package keeps its known-link and last-write states and its warnings.

### Plant explorer: full page

- **Headline:** "N changes cannot be approved today", counted from the data.
- **Subline:** check time and the C4 clock line.
- **Path view:** there is no whole-plant map. Hovering, focusing or opening a row shows that change's PathDrawing
  (from the row's new `map`) in a sheet beside the table. It is empty with a hint until a row is chosen.
- **Tally:** four cells, one per status, each with a count and a one-line meaning.
- **Filters:** the four that exist today, including "open".
- **Table:**
  - columns: work item, equipment, change and note, verdict now, a LimitBar with value and limit, approval, and Jira
    status;
  - rows sort BLOCK first;
  - a row is a link to the work item;
  - "Approved on older plant data" is shown as such, never as a green Approved.
- Today's second table, items with no change, stays below.
- Below 900 px the table collapses to work item, change and verdict.

### Register admin page

1. **"In use" strip:** from `registerStatus.counts`, plus the hash and import time when they exist.
2. **Step 1:** paste a CSV. The text area is labelled. Buttons: Check, Import (disabled on the bundled sample) and
   "Show the register in use as CSV".
3. **Step 2:** what the import would change.
   - Added, changed and removed tags, and a was / now / moved table from `valueDiff`.
   - Errors, values moved ten times or more, out-of-range values and dropped values are shown as banners. Their words
     are today's.
4. **Import history:** shown as a revision table.
5. **Sample install controls** (`sample.tsx`): recreate and remove, kept on this page.

## Build

```text
apps/forge/ui/                  Vite + React 18 + TS workspace
  index.html                    one entry; routes by view.getContext().moduleKey
  src/main.tsx                  bridge context → <Panel mode/> | <Explorer/> | <Register/>
  src/tokens.css  src/base.css  fonts/ (woff2 + OFL.txt)
  src/parts/                    the components above, each with a test
  src/screens/Panel.tsx  Explorer.tsx  Register.tsx
  src/data.ts                   typed invoke wrappers (types imported from the existing frontend modules)
apps/forge/static/ui/           build output (git-ignored); all four resources point here
```

- `npm run build` in `apps/forge` builds the backend, then the UI. `npm run deploy` already runs build.
- Pure helpers (`gauge`, `look`, `next`, `historyGroups`, `magnitude`, `plantMapSvg` data parts, `registerHints`) move
  to `apps/forge/shared/`. Both the old UI Kit files (until deleted) and the new UI import them there, so there is one
  copy.
- If Forge refuses four resources with the same `path`, the build copies the output into one folder per resource.
  This is the builder's call; check it in the Foundation deploy.

### Order and fallbacks

0. **Data PRs** (the three fields above). Small, backend only. They can run alongside the Foundation.
1. **Foundation**, a merge gate for everything else:
   - the workspace, tokens, fonts, Button, Sheet and Annunciator, and the bridge wrapper;
   - the explorer module switched to Custom UI with a minimal list;
   - deployed to dev, proving CSP, fonts, routing and auto-resize.
2. **Panel and Explorer, in parallel.**
3. **Register.**
4. **Cleanup:**
   - delete the UI Kit screens;
   - rewrite the source-text tests;
   - update the README screenshots.

At every step, `main` works. A screen not yet ported keeps `render: native` and its UI Kit file.

## Left to the builder

- The exact layout algorithm for PathDrawing on unusual paths (branches, more than five items). Keep it to one line
  plus one branch, and truncate with "+N more" beyond that.
- Breakpoints inside the 360–480 px panel range.
- Animation easing curves, within the 2.4 s budget.
- Test granularity, as long as each part has one behavioural test and each screen has one render test per verdict.
