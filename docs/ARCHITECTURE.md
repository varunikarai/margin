# Architecture

Margin is one pure engine and several Jira surfaces that call it the same way.
Every verdict on a recorded change is made by `assessRaw` (refuse a highest
liquid temperature below the closed-in one, then `checkRaw`: parse the change,
run the engine, word the verdict), so given the same change, plant data and time, the validator,
the panel, Rovo and MCP give the same verdict.

```mermaid
flowchart LR
  subgraph Jira
    WI[MOC work item<br/>property margin.change]
    WV[Workflow validators<br/>Approve, and Close for C4<br/>and stale approvals]
    PN[Issue panel and<br/>context panel]
    AP[Admin page<br/>equipment register]
    GP[Global page<br/>plant explorer]
    CL[Daily C4 clock<br/>scheduledTrigger]
  end
  subgraph Agents
    RV[Rovo agent, skill<br/>and actions]
    MCP[rovo:mcp tools<br/>check_change, check_pressure_change,<br/>check_line_change, explain_verdict,<br/>draft_moc_package]
  end
  WI --> CK
  WV --> CK
  PN --> CK
  GP --> CK
  CL --> CK
  CL --> CLK[(C4 clock flags<br/>Jira app property)]
  CLK --> GP
  CLK --> PN
  RV --> CK
  MCP --> CK
  PS[(Plant data<br/>bundled demo plant, or<br/>Forge SQL register)] --> CK
  SU[Setup on install or upgrade<br/>trigger → queue → consumer] --> WI
  CK[check.ts<br/>assessRaw] --> E{{Engine<br/>evaluate, pure}}
  E --> AS[Assessment<br/>verdict, limits, arithmetic, maths]
  AS --> H[(Verdict history<br/>Jira app properties)]
  AS --> PKG[MOC package<br/>Confluence page]
  AP --> PS
  TWG[Teamwork Graph<br/>equipment history] --> PN
```

## Principles
- **The engine decides, nothing else does.** `evaluate(change, plant, config,
  checks, now)` in `packages/engine` is a TypeScript function with no I/O and
  no language model. The time is an input: when a caller passes no `now`,
  `evaluate` uses the current time, which is what the Forge app does. Rovo and the MCP tools pass its verdict
  on unchanged; `explain_verdict` restates it from a fixed template.
- **Fail closed.** Missing, malformed or contradictory data gives NEEDS_DATA,
  never PASS. The validator refuses when it cannot run the check, and refuses
  an approval it cannot record in the history. A half-finished register import
  makes every check refuse until an import completes.
- **Every number is traceable.** Each check result carries every input it read
  with units, sources (VENDOR, DATASHEET, ESTIMATE, USER, or CONSTANT for a
  fixed value of the method such as g) and references, inputs that are not
  numbers (C1 text fields, C4 times, C5 relief scenarios) as text, the
  formula and its version, every arithmetic step and the citations. The panel
  shows all of it ("show the maths").
- **Two implementations, one truth.** Shared JSON vectors in `test-vectors/`
  bind the TypeScript engine and the Python verifiers in `verification/`, which
  also run a differential test against the engine. Which rules are still waiting
  for the second author's sign-off is listed
  [there](../verification/README.md).

## The engine
| Status | Meaning | Approval gate |
|---|---|---|
| PASS | Inside every limit checked | proceeds |
| NEEDS_MOC | Not a replacement in kind, so it needs MOC review (this work item is that review) | proceeds |
| NEEDS_DATA | A limit could not be confirmed with the data on record | refused |
| BLOCK | A limit is exceeded, or protection is out of order | refused |

Six checks, each with its basis in [ENGINEERING-BASIS.md](ENGINEERING-BASIS.md):
C1 replacement in kind, C2 pump shutoff pressure against downstream design,
C3 protection layer order, C4 temporary change clock, C5 relief basis,
C6 trapped-liquid thermal expansion. The verdict is the most severe status
among the checks that apply (BLOCK, then NEEDS_DATA, NEEDS_MOC, PASS). Two
rules sit around the six: a value ten times or more off the record adds a
NEEDS_DATA, so a pass on it cannot stand (a BLOCK still does), and a change is
also checked together with the approved changes on the same pressure path (B7).

## One check, end to end
1. The change lives on the work item as JSON in the issue property
   `margin.change`, written by the panel form as the person saving it (and
   by setup, as the app, for the demo changes), always through
   `parseChange`. The Rovo actions and MCP tools read it by work item key (MOC
   keys only), or check values given to them directly without writing anything.
2. `check.ts` reads it, loads the plant through `getPlant()` and calls
   `assessRaw`, which returns an `Assessment`: status, whether approval may
   proceed, a headline, the limits for the gauges, and one line per check.
3. The run is stored as a verdict record, with hashes of the change and the
   plant data, the engine and formula versions, so it can be replayed later
   and an approval can be flagged when the change or the plant changed since.
4. Each surface words the same Assessment: Jira's refusal message, the panel,
   the Rovo and MCP answer, or the MOC package page.

## Where data lives
| Data | Store | Written by |
|---|---|---|
| Proposed change | Issue property `margin.change` (the plant explorer reads it for every item, and writes nothing) | panel form (as the person saving); setup (as the app) for the demo changes. The check tools only read it |
| Plant data (default) | `demo-plant/plant.json`, bundled into the app | `demo-plant/build_plant.py` |
| Plant data (`MARGIN_PLANT_SOURCE=sql`) | Forge SQL table `equipment`, plus a register state in `@forge/kvs` (ready or importing, with the plant hash). Both are per installation, so each import is also written to the Jira app property `margin.register.current`, and the Confluence installation (where MCP tools run) checks against that copy | seeded at install; replaced from the admin page's CSV import |
| Verdict history | Jira app properties: one per run, `margin.run.<key>.<time>.<id>`; each plant data set once under `margin.plant.<sha256>`. Older runs stay readable in the Custom Entity Store entity `verdict` | every engine run on a work item, from either installation (only the app can write it) |
| In-force ledger (which approved changes B7 counts) | Jira app property per work item, `margin.inforce.<key>` (pending, approved or closed) | the *Approve* and *Close* checks (only the app can write it) |
| Searchable verdict | Issue property `margin`, indexed for JQL: a copy of the latest verdict, not the record | every stored run, and the daily C4 clock, as the app |
| Setup records | Project properties `margin.setup`, `margin.demo` and `margin.records`; `margin.sample` on each sample item | setup |
| Register import history | Jira app properties: one per import, `margin.import.<time>.<id>` (account, time, plant hash before and after, tags added, changed and removed) | the admin page's CSV import (only the app can write it) |
| C4 clock flags | Jira app property `margin.clock`: the last run's time, how many open temporary changes it checked, the overdue ones with C4's line, the ones with no end date | the daily scheduled trigger (only the app can write it); read by the plant explorer and the panel |
| MOC package link | Jira app property `margin.package.<key>` | panel button, `draft_moc_package` |
| MOC package | Confluence page per change, linked from the item | panel button, `draft_moc_package` |
| Equipment history | read live from the Teamwork Graph, as the viewing user | nothing (seeded demo records at install) |

## Install and setup
On install or upgrade, the lifecycle trigger (`margin-setup`) only puts one
job on the `margin-setup` queue, because Forge stops a trigger after 25 s; if
the queue refuses, it does what fits in those 25 s and a reinstall finishes
the rest. The queue consumer (`margin-setup-consumer`, up to 300 s, one job at
a time, a failed step retried a minute later) runs the setup in
`setup.ts`: it finds or creates the MOC project, seeds eight demo changes and the
plant records around them (incident items, links, a datasheet page per
equipment), creates the Margin MOC workflow (Draft →
Technical review → Hazard review → Approved → Implemented (PSSR) → Closed,
shape and gates in `core/mocWorkflow.ts`) with the design-limit check on
*Approve* and the close check on *Close* (C4, then an approval the plant data
or the change has moved away from), and moves the project's change
work type onto it while the project still has its template workflow. Any
other workflow of the project gets the design-limit check on every transition
into a Done status. With `MARGIN_PLANT_SOURCE=sql`
it first seeds the SQL register from the demo plant. Every step logs and carries
on; setup deletes nothing, so a reinstall reuses what is there. See
[apps/forge/INSTALL.md](../apps/forge/INSTALL.md).

## Who acts as whom
- The validator reads the change as the app, and records who made the
  transition with the verdict.
- Teamwork Graph reads always run as the viewing user, so the history shows
  only what that person may see.
- The plant explorer searches the MOC project and reads each change as the
  viewing user, so it lists only items that person may browse. It computes
  every verdict through `assessRaw` and records none.
- The daily C4 clock has no user: it searches the open items of the MOC
  project and stores its flags as the app. Its run is not a verdict record.
- The MOC package is written as the user, and as the app only when
  Confluence refuses the person (the page holds engine output only).
- Only the admin page can call the register resolver, and Jira shows that
  page to Jira administrators only. Each call also asks Jira, as the
  calling user, whether they hold the global ADMINISTER permission, and
  refuses if not or if the answer cannot be had.

## Forge modules
Every module in `apps/forge/manifest.yml`, with what it does, is in the table
in [apps/forge/README.md](../apps/forge/README.md#what-is-in-it): two workflow
validators, the issue panel and context panel, the admin page and the global
page, six actions (three checks sharing one function), the Rovo agent and
skill, the MCP module, the JQL-searchable verdict property, the SQL register, the
setup trigger and its queue consumer, and the daily scheduled trigger.

## Layout
| Path | What |
|---|---|
| `packages/engine` | Contracts, typed units, the six checks, `evaluate()` |
| `apps/forge/backend/core` | Pure app logic: parsing, verdict wording, history and replay, maths, register CSV, MOC package, workflow wiring |
| `apps/forge/backend` | Forge I/O: validator, resolvers, actions, setup, stores, Jira, Confluence and Teamwork Graph calls |
| `apps/forge/src/frontend` | Pure logic the Custom UI imports: next steps, limit bars, history groups, the wording of statuses and errors (the MOC package uses the limit bars too) |
| `apps/forge/ui` | Custom UI (React, built with Vite to `static/ui`): the issue panel, the context panel, the register page, the plant explorer and their shared parts |
| `apps/forge/skills` | The Rovo skill (`SKILL.md`) |
| `apps/playground` | The engine and the app's check path in one static page |
| `verification` | Python verifiers and differential tests |
| `test-vectors` | Shared vectors, one file per check, plus the input guard and B7 |
| `benchmark` | 42 pre-registered cases against three gates |
| `replay` | Four changes from published incident reports ([REAL-CASE-REPLAY.md](REAL-CASE-REPLAY.md)) |
| `demo-plant` | The invented 50-item plant, 40 invented changes, the register CSV and the measured run ([MEASURED.md](MEASURED.md)) |
| `docs` | Engineering basis, architecture, Teamwork Graph queries, measured results |
