# Margin

[![CI](https://github.com/varunikarai/margin/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/varunikarai/margin/actions/workflows/ci.yml)

**The engineering check every plant change has to pass before Jira lets it through.**

**Judging?** [JUDGES.md](JUDGES.md): install, the eight sample verdicts with
their numbers, where to look, how to remove the sample, and how to re-run
every number.

Ravi logs a bigger impeller on pump P-101 as like-for-like. Margin does the
arithmetic: at shutoff the pump can now reach **10.8 barg**, above the
**10.0 barg** design pressure of exchanger E-101, a case its relief study
never covered. Jira refuses the change. The same swap on P-102, whose
exchanger is rated 16 barg, goes through.

> Built for Atlassian Codegeist 2026, Specialized Industries.
> **Status: in development.** All six checks are in the engine, and everything
> under "What works today" runs on the development Jira site: app version
> 9.5.0, deployed 2026-12-12 from `a/judges-reset` `eeff8ec` (main with this
> branch merged). The same day its sample was removed and re-created from the admin
> page, so the seven changes are now MOC-23 to MOC-29 and the incidents
> MOC-30 to MOC-32. The screenshots below were taken earlier, on MOC-13, the
> same P-101 change.

## Try it in five minutes
1. **Install, nothing to set up.** Install from the link in
   [apps/forge/INSTALL.md](apps/forge/INSTALL.md), in Jira and then in
   Confluence on the same site. Within a minute or two the app creates the
   **Plant Changes** project (key `MOC`, or `PMOC` if your site already has
   a `MOC` project, which Margin leaves alone), puts it on its MOC workflow with
   Margin's checks on *Approve* and *Close*, and adds eight demo changes
   and the equipment records. Refresh the project.
2. **The refusal.** Open *P-101: replace impeller 240 mm → 260 mm*, move it
   through Technical review and Hazard review, and choose *Approve*. Jira
   refuses it: 10.80 barg at shutoff against E-101's 10.00 barg design
   pressure. *Show the maths* in the Margin panel gives every step. *P-102*
   with the same impeller goes through.
3. **What the approver does next.** The 10.80 barg is an estimate from the
   affinity law. *P-101: 260 mm impeller, vendor curve attached* is the same
   change with the vendor's shutoff head (100 m): 9.84 barg, below the limit,
   so it goes on to MOC review.
4. **NEEDS_DATA.** *P-101: replace impeller 240 mm → 245 mm* has no vendor
   curve, and its estimate, 9.76 barg, is within 10% of E-101's design
   pressure, so Margin will not call it safe: NEEDS_DATA, and *Approve*
   refuses it.
5. **The Close re-check.** Approve *P-101: replacement impeller from a new
   supplier (240 mm, same spec)* (PASS) and move it to *Implemented (PSSR)*.
   In its panel, *Propose a change* with a 260 mm impeller and *Save and
   check*. *Close* is now refused: the change was edited after its approval
   and checks as BLOCK today, so it goes back through Approve.

Privacy: [PRIVACY.md](PRIVACY.md). Help: [SUPPORT.md](SUPPORT.md).

## See it
The verdict on MOC-13 (P-101, 240 mm → 260 mm impeller), with help for the
numbers a first-time reader meets:

<img src="docs/img/panel-block.png" alt="Margin panel on MOC-13: BLOCK, approval refused, C2 10.80 barg against E-101's 10.00 barg design pressure, with plain-language help for barg, shutoff pressure and design pressure" width="560">

The plant map on the same change: the pressure path from P-101 at shutoff,
red where it fails (E-101 and the relief valve whose basis does not cover a
blocked outlet), with E-101's input and source opened:

<img src="docs/img/plant-map-block.png" alt="Margin plant map on P-101 260 mm: P-101 BLOCK, shutoff 10.80 barg (estimate), to E-101 EXCEEDED, design 10.00 barg, to PSV-101 BASIS INVALID, set 10.00 barg, all red; under it 'P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg' and E-101.designPressure 10 barg, datasheet, nameplate" width="560">

The same map for P-102 (all clear, its relief valve read only from the
register) and for P-101 at 245 mm (too close to confirm on an estimate):
[P-102](docs/img/plant-map-pass.png), [NEEDS_DATA](docs/img/plant-map-needs-data.png).

"Show the maths": every step of the arithmetic, the estimate flagged, and the
check it hands on to (C5, relief basis):

<img src="docs/img/show-the-maths.png" alt="C1 and C2 arithmetic for MOC-13: H0 = 95 m x (260/240)^2 = 111.493 m, rho g H0 = 9.2968 bar, p_max = 10.7968 barg, exceeded" width="560">

The plant explorer: every change in the project, its verdict computed now,
its approval state and the overdue temporary ones, as flagged by the daily C4 clock:

<img src="docs/img/plant-explorer.png" alt="Margin plant explorer filtered to approval refused: MOC-18 NEEDS_DATA, MOC-17 BLOCK, overdue and flagged by the daily C4 clock, edited after approval, MOC-13 BLOCK" width="700">

Screenshots from the development site, 2026-12-05; the plant map, 2026-12-12 (app 9.7.0).

## What works today
- **Engine:** typed physical units (adding a pressure to a length is an
  error), a pure `evaluate(change, plant)` and checks C1 to C6. Every
  result carries its inputs, units, sources and each arithmetic step.
- **Changes that only fail together (B7):** on *Approve*, C2, C3, C5 and C6
  run again with every change already approved on the same pressure path in
  force. Two sample changes on P-101 each pass alone, a 260 mm impeller on its
  vendor curve (9.84 barg) and a higher suction pressure (9.82 barg); once one
  is approved, Jira refuses the other: 10.24 barg against E-101's 10.00
  ([basis](docs/ENGINEERING-BASIS.md#b7)). Not yet deployed to the
  development site.
- **Plant map:** above the gauges, the pressure path the change puts load on:
  the pump, its discharge line, the items it feeds and the relief valve that
  protects each, drawn from the engine's own trace and the register's
  topology. Each node carries its tag, its decision in words (EXCEEDED,
  WITHIN, NOT CONFIRMED, MOC REVIEW, NO DATA, BASIS INVALID) and its numbers, the same
  numbers "show the maths" shows; the failing chain is red and bold. One plain
  line says it ("P-101 at shutoff can reach 10.80 barg (estimate); E-101 is
  rated 10.00 barg."), and a button per node shows the inputs it rests on with
  their sources. A line that can be closed in full of liquid (C6) is drawn as
  one node. A change with no pressure path, such as a temporary-change clock,
  draws no map.
- **MOC workflow:** setup creates a management-of-change lifecycle in Jira
  (Draft → Technical review → Hazard review → Approved → Implemented (PSSR)
  → Closed, modelled on management of change under OSHA 29 CFR 1910.119(l),
  with a status for the pre-startup safety review of 1910.119(i)) and puts
  the demo project on it. It checks the engineering of a change; the rest of
  what (l) asks, such as updating procedures and training, stays with the
  site.
- **Approval gate:** a Jira workflow validator on *Approve* refuses a BLOCK or
  NEEDS_DATA change and shows the arithmetic. It fails closed. On *Close*, a
  temporary change past its approved end (C4) is refused until someone
  records a decision: removed, or extended through a new review. Close also
  refuses a change that would now be refused when the plant data (a register
  import) or the change itself has changed since its approval: it goes back
  through Approve first. A change recorded on a work item that sets no design
  value (only notes, for a permanent change) or gives a line's highest liquid
  temperature below the one it is closed in at checks as NEEDS_DATA, so
  Approve refuses it, however it was written.
- **Panel:** the verdict on every MOC work item, a gauge for each limit with a one-line
  explanation of barg, pump shutoff pressure and design pressure, what to do next, a form to
  propose a change (pump, setpoints, or a line or exchanger shell that can now be closed in; a value ten times off its design value gets "Check the unit" under it, as does a suction or closed-in pressure a tenth of it, and *Approve* refuses it until the value or the plant register is corrected; a value it cannot read as a number, such as `9,5` or `260 mm`, is named before it is saved), the verdict history, and "show the maths": for each check the arithmetic, the
  formula and its version, every input the check read with its unit, source and reference (old
  and new values, the expiry and evaluation time, the relief scenarios; g marked as a constant,
  not as entered), the results and what the formula rests on, enough to redo it by hand. The panel, its collapsed glance, the plant
  explorer and the register page use the same four status lozenges (BLOCK, NEEDS_DATA, NEEDS_MOC,
  PASS), and each says what failed and what to do next, with a retry where one helps, instead of a blank view.
- **Playground, no install:** one static page (`apps/playground`, 89 KiB,
  a single file) runs the same engine and the same check path as the Jira
  app on the demo plant, in the browser, with no server and no network calls.
  Pick one of the eight demo changes, or edit a pump (impeller, speed, vendor
  shutoff head), a vessel's setpoints or a line, and the verdict, the four
  status lozenges and every arithmetic step update as you type: P-101's
  impeller at 240 mm is PASS, 240.5 to 248.5 mm NEEDS_DATA, 249 mm and up
  BLOCK. Run it locally with `npm ci` then `npm run playground` (it serves
  on http://localhost:5180), or `npm run build:playground` and open
  `apps/playground/dist/index.html`. Screenshots:
  [NEEDS_DATA](docs/img/playground-pump-needs-data-light.png),
  [BLOCK, dark](docs/img/playground-pump-block-dark.png),
  [L-101 closed in](docs/img/playground-line-block-light.png).
- **Plant explorer:** one Jira page (Apps → Margin plant explorer) lists the
  work items in the MOC project (the newest 200) with its equipment, change type, the verdict
  computed now and whether its approval still holds (the change edited since, or
  approved on plant data a register import has changed since), filtered to open, refused
  or overdue temporary changes, under a count of verdicts by status. It
  records nothing.
- **Daily C4 clock:** once a day Margin runs C4 on the open temporary changes
  in the MOC project (the newest 200 open items) and flags the overdue ones; the plant explorer and the
  panel show the flag. It is never recorded as a verdict or an approval.
  The same run refreshes each open item's searchable verdict (below).
- **Search with JQL:** the latest verdict on each work item is copied to the
  issue property `margin`, which Jira indexes: the verdict, the check that
  decided it, whether its approval still holds, and whether a temporary
  change is overdue. Every stored run writes it (the validators, the panel's
  save and re-check, Rovo and MCP, the MOC package), and so does the daily
  clock, as computed that day. `project = MOC AND issue.property[margin].verdict = BLOCK`
  lists the refused changes; the short names `marginVerdict`,
  `marginFailingCheck`, `marginApprovalHolds` and `marginOverdue` work too
  (`marginApprovalHolds = no`: approved, then edited or checked against plant
  data that has changed since). It is an index, not the record: the verdict
  history stays the record. Fields and saved filters:
  [docs/ROVO-AGENT.md](docs/ROVO-AGENT.md#search-the-verdicts-with-jql).
- **Your own plant data:** a Jira admin page imports the equipment register as
  CSV (one row per value, checked line by line, all or nothing; a value no
  field can take, such as a negative flow or a pressure below absolute zero,
  a misspelt field a check reads, such as `alarmhigh`, or a pressure in bare
  bar or psi, which does not say gauge or absolute, two tags that differ
  only in letter case, or a field on a kind of item its check never reads it on,
  such as an impeller on a vessel, is refused with its line)
  into a Forge SQL register; before import it lists any value that would move ten times or
  more (a specific gravity entered as kg/m3, psi as barg, MPa as barg on a suction), any liquid property with nothing on record that is outside the usual range for a liquid (a compressibility copied per psi), and any alarm, trip, relief
  valve or other value a check reads that the import would leave out. The demo plant ships in the same format.
- **Equipment history:** under the verdict, the panel shows the equipment's
  past incidents, other changes and its datasheet page, read from the
  Teamwork Graph as the person viewing the item; the MOC package carries the
  same history. The queries: [docs/TEAMWORK-GRAPH.md](docs/TEAMWORK-GRAPH.md).
- **Verdict history:** every run on a work item (validator, panel save or
  re-check, Rovo or MCP, MOC package) is stored with its inputs and hashes,
  and can be replayed. The explorer, the glance and the daily clock compute
  without storing.
- **MOC package:** one button (or the `draft_moc_package` tool) writes the
  review record for a change to Confluence: the change, the verdict, each
  check's arithmetic, the limits, the equipment history, the hash trail and an
  empty sign-off table. Written again, it updates the same page.
- **Agents:** a Rovo skill and five MCP tools that pass on the engine's
  verdict unchanged: three checks (`check_change` for a pump,
  `check_pressure_change` for a setpoint, design or set pressure,
  `check_line_change` for a line that can be closed in), `explain_verdict` and
  `draft_moc_package`. Every tool takes a work item key from the MOC project
  only, and refuses any other key (`HR-5`, `MOX-1`) before reading anything.
  The checks refuse any value ten times or more off the
  record (NEEDS_DATA, with the value named), and a value for a field
  the equipment does not have, as the form's save does, or an input whose name
  is a near miss of a field (`densityKgM3`, `density_max_kg_m3`) rather than checking without it, or a
  permanent change given only as a description, an end date with no change
  type, or new values given with a work item key (the key checks the change
  stored on that item). The skill's instructions, which tool to call for
  what: [SKILL.md](apps/forge/skills/review-plant-change/SKILL.md).
- **Margin MOC reviewer (Rovo agent):** ships with the app, in Rovo chat and
  beside any MOC work item. With no key typed it reviews the item it is open
  on: the verdict and every arithmetic line as the engine gave them, the data
  still missing, why (`explain_verdict`), the MOC package on request, and
  `post_verdict_comment`, which posts the verdict with its arithmetic as a
  comment from the person who asked. It refuses any work item outside the MOC
  project, and it approves, moves and assigns nothing. A work item can be
  assigned to it (once a site admin enables it for work items): it checks the
  item and drafts the verdict for the assigner to post. Checked on the
  development site: [docs/ROVO-AGENT.md](docs/ROVO-AGENT.md).
- **Tests:** 279 engine, 849 Forge app and 364 independent Python verifier
  tests, plus shared vectors and a differential run between the two (`npm
  test` also runs the playground's 25 and the benchmark's 11).

```bash
npm ci
npm test                       # engine + Forge app
npm run typecheck
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest -q verification         # independent Python verifiers
```

Node 22 or newer (`.nvmrc`) and Python 3.12 or newer. The virtual environment
keeps the verifiers' packages out of the system Python, which on macOS and
recent Linux refuses a plain `pip install`. Run `npm ci` before `pytest`: the
differential tests call the engine through Node and are skipped without it.

## The checks
| | Check | Question it answers |
|---|---|---|
| C1 | Replacement in kind | Is this really like-for-like, or does it need change management? |
| C2 | Pump shutoff pressure | Can the pump now push downstream equipment past its design pressure, with no relief valve sized for it? |
| C3 | Setpoint ordering | Do operating, alarm, trip, relief set and design pressure still sit in the right order? |
| C4 | Temporary-change clock | Has a temporary change outlived its expiry? |
| C5 | Relief basis | Does the change create an overpressure case the relief study never covered? |
| C6 | Trapped-liquid thermal expansion | Can heated, blocked-in liquid overpressure a line or exchanger shell? |

The physics behind each check, with derivations, assumptions and limits:
[docs/ENGINEERING-BASIS.md](docs/ENGINEERING-BASIS.md). How much of OSHA
1910.119(l) and of the OSHA 3918 refinery findings the checks cover, and
where it is partial (C3 asks for a transmitter's setpoint on the item it protects; C5 has no
MAWP or set-pressure rule and covers a pump's blocked outlet only):
[what the checks cover](docs/ENGINEERING-BASIS.md#coverage).

## Independent verification
Every check has an author and an independent verifier. The verifier re-derives
the formula and writes a separate implementation in Python. Both run the same
vectors in [`test-vectors/`](test-vectors/), and a differential test feeds both
thousands of random changes. All six checks have their Python verifier. Both
sides agree on every shared vector, and the differential runs agree on 3,000
of 3,000 random changes per check (C1: the 2,744 the basis decides); the few
known disagreements are pinned by tests. B7's joint evaluation has a Python
mirror on top of those verifiers; it agrees on 10 of 10 vectors and on 2,000 of
2,000 random sets of open changes.
Questions remain open for the authors of C1 and C2, and neither side
applies C5's MAWP and 105% / 110% set-pressure rule yet; each is listed in
[verification/](verification/).

## Measured
On the invented 50-item demo plant, 40 invented MOC requests: the approval gate refuses 16 (9 BLOCK, 7 NEEDS_DATA), 16 go to MOC review and 8 pass.
The plant and the requests are made up for the demo, not taken from a site, so
this shows what the engine decides on a realistic mix, not a real-world rate.
Every change and its verdict: [docs/MEASURED.md](docs/MEASURED.md). CI reruns
it and fails if this page or that sentence drifts.

Benchmark, 42 pre-registered cases (7 from public incident reports): false approvals 16 of 17 for a status-only gate, 14 for a checklist gate, 1 for Margin; Margin refused 1 of 17 safe changes.
The expected verdicts were set by the process-safety owner and committed before
any gate existed. The one safe change Margin refuses is CON-10, a larger
impeller on a pump whose relief valve is sized for the old one: the expected
answer is review, Margin asks for the new impeller's flow first, because the
flow on record is the old curve's and a larger impeller only adds to it
(C5-1.1.0). C2-1.3.0 was written after seeing that case. The expected verdicts
have not changed. Margin's remaining miss (a temporary trailer inside its approved
period) is in [benchmark/RESULTS.md](benchmark/RESULTS.md).

## How to check every number
Each number on this page, what kind of number it is, and the command that
gives it again from a clone (after `npm ci` at the root).

| Number | Kind | Check it with |
|---|---|---|
| 10.8 barg (P-101 at shutoff with a 260 mm impeller) | calculated: an affinity-law estimate, 95 m × (260/240)² = 111.493 m, then 1.5 barg + 850 kg/m³ × 9.81 m/s² × 111.493 m = 10.7968 barg | `cd apps/forge && npx vitest run test/core.test.ts` (asserts 10.7968 and the wording); the panel's "show the maths" prints every step |
| 10.0 and 16 barg (E-101, E-102 design pressures), 95 m, 1.5 barg, 850 kg/m³ | invented demo data | `demo-plant/plant.json`, generated by `python3 demo-plant/build_plant.py` (CI fails if the two differ) |
| 50 items | count of invented demo data | `node -e "console.log(require('./demo-plant/plant.json').items.length)"` |
| Six checks, four verdicts | count | `ls packages/engine/src/checks`; the four statuses in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Seven demo changes and their verdicts | measured by test | `cd apps/forge && npx vitest run test/demo.test.ts` |
| 40 requests: 16 refused (9 BLOCK, 7 NEEDS_DATA), 16 to MOC review, 8 pass | measured on invented data, not a real-world rate | `node --experimental-strip-types --no-warnings demo-plant/measure.ts --check` (fails if [docs/MEASURED.md](docs/MEASURED.md) or the sentence under "Measured" drifts) |
| Benchmark: false approvals 16 / 14 / 1 of 17 (status-only, checklist, Margin); Margin 1 false refusal of 17 safe (CON-10: it asks for the new impeller's flow) | measured on 42 pre-registered cases, 35 constructed and 7 rebuilt from public reports with assumed values marked; not a real-world rate | `npm run benchmark -- --check` (fails if [benchmark/RESULTS.md](benchmark/RESULTS.md) drifts); every case and miss is listed there |
| Red team: 117 attacks across 8 categories, 0 got past (2 before the input guard, 4 before the in-force ledger) | measured on an in-memory site against the real validators and tools | `npm run redteam` (fails if the line in [docs/MEASURED.md](docs/MEASURED.md#red-team) drifts) |
| Test counts (engine, Forge app, Python verifiers) | measured | `npm test` prints the engine and Forge app counts; `pytest -q verification` the Python count. CI runs all three on every PR |
| Shared vectors and differential agreement | measured | `pytest -q verification` (the `*_vectors` and `*_differential` tests; the differentials need Node and `npm ci`); vectors per file in [test-vectors/](test-vectors/) |
| Newest 200 work items (plant explorer, daily clock) | a limit in the code | `MAX_ITEMS` in `apps/forge/backend/project.ts` |
| App version 8.19.0 on the development site | as deployed, 2026-12-11, from main `7ee7f3f` | not reproducible from a clone: `forge deploy` prints it for the deployer |

## Repository
| Path | What |
|---|---|
| [`packages/engine`](packages/engine) | Engine: contracts, units, checks |
| [`apps/forge`](apps/forge) | Atlassian Forge app ([install](apps/forge/INSTALL.md)) |
| [`verification`](verification) | Independent Python verifiers |
| [`test-vectors`](test-vectors) | Shared test vectors |
| [`demo-plant`](demo-plant) | The 50-item demo plant, its generator, 40 demo changes and the measurement |
| [`docs`](docs) | [Engineering basis](docs/ENGINEERING-BASIS.md), [architecture](docs/ARCHITECTURE.md), [Teamwork Graph queries](docs/TEAMWORK-GRAPH.md), [measured results](docs/MEASURED.md) |

## Team
Aeshvarya Awasthi (Chemical Engineering) and Varunika Rai (Engineering
Physics), IIT Jodhpur.
