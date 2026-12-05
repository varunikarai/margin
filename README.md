# Margin

**The engineering check every plant change has to pass before Jira lets it through.**

Ravi logs a bigger impeller on pump P-101 as like-for-like. Margin does the
arithmetic: at shutoff the pump can now reach **10.8 barg**, above the
**10.0 barg** design pressure of exchanger E-101, a case its relief study
never covered. Jira refuses the change. The same swap on P-102, whose
exchanger is rated 16 barg, goes through.

> Built for Atlassian Codegeist 2026, Specialized Industries.
> **Status: in development.** All six checks are in the engine, and everything
> under "What works today" runs on the development Jira site (app version
> 8.9.0, 2026-12-06).

**Install it:** [apps/forge/INSTALL.md](apps/forge/INSTALL.md). It works on a
site with no setup: the app creates its project, six demo changes and the
approval check.
Privacy: [PRIVACY.md](PRIVACY.md). Help: [SUPPORT.md](SUPPORT.md).

## See it
The verdict on MOC-13 (P-101, 240 mm → 260 mm impeller), with help for the
numbers a first-time reader meets:

<img src="docs/img/panel-block.png" alt="Margin panel on MOC-13: BLOCK, approval refused, C2 10.80 barg against E-101's 10.00 barg design pressure, with plain-language help for barg, shutoff pressure and design pressure" width="560">

"Show the maths": every step of the arithmetic, the estimate flagged, and the
check it hands on to (C5, relief basis):

<img src="docs/img/show-the-maths.png" alt="C1 and C2 arithmetic for MOC-13: H0 = 95 m x (260/240)^2 = 111.493 m, rho g H0 = 9.2968 bar, p_max = 10.7968 barg, exceeded" width="560">

The plant explorer: every change in the project, its verdict computed now,
its approval state and the overdue temporary ones, as flagged by the daily C4 clock:

<img src="docs/img/plant-explorer.png" alt="Margin plant explorer filtered to approval refused: MOC-18 NEEDS_DATA, MOC-17 BLOCK, overdue and flagged by the daily C4 clock, edited after approval, MOC-13 BLOCK" width="700">

Screenshots from the development site, 2026-12-05.

## What works today
- **Engine:** typed physical units (adding a pressure to a length is an
  error), a pure `evaluate(change, plant)` and checks C1 to C6. Every
  result carries its inputs, units, sources and each arithmetic step.
- **MOC workflow:** setup creates a management-of-change lifecycle in Jira
  (Draft → Technical review → Hazard review → Approved → Implemented (PSSR)
  → Closed: management of change under OSHA 29 CFR 1910.119(l), with the
  pre-startup safety review of 1910.119(i)) and puts the demo project on it.
- **Approval gate:** a Jira workflow validator on *Approve* refuses a BLOCK or
  NEEDS_DATA change and shows the arithmetic. It fails closed. On *Close*, a
  temporary change past its approved end (C4) is refused until someone
  records a decision: removed, or extended through a new review.
- **Panel:** the verdict on every MOC work item, a gauge for each limit with a one-line
  explanation of barg, pump shutoff pressure and design pressure, what to do next, a form to
  propose a change (pump, setpoints, or a line that can now be closed in), the verdict history, and "show the maths": for each check the arithmetic, the
  formula and its version, every input the check read with its unit, source and reference (old
  and new values, the expiry and evaluation time, the relief scenarios; g marked as a constant,
  not as entered), the results and what the formula rests on, enough to redo it by hand. The panel, its collapsed glance, the plant
  explorer and the register page use the same four status lozenges (BLOCK, NEEDS_DATA, NEEDS_MOC,
  PASS), and each says what failed and what to do next, with a retry where one helps, instead of a blank view.
- **Plant explorer:** one Jira page (Apps → Margin plant explorer) lists the
  work items in the MOC project (the newest 200) with its equipment, change type, the verdict
  computed now and whether its approval still holds, filtered to open, refused
  or overdue temporary changes, under a count of verdicts by status. It
  records nothing.
- **Daily C4 clock:** once a day Margin runs C4 on the open temporary changes
  in the MOC project (the newest 200 open items) and flags the overdue ones; the plant explorer and the
  panel show the flag. It is never recorded as a verdict or an approval.
- **Your own plant data:** a Jira admin page imports the equipment register as
  CSV (one row per value, checked line by line, all or nothing) into a Forge
  SQL register; the demo plant ships in the same format.
- **Verdict history:** every run on a work item (validator, panel save or
  re-check, Rovo or MCP, MOC package) is stored with its inputs and hashes,
  and can be replayed. The explorer, the glance and the daily clock compute
  without storing.
- **MOC package:** one button (or the `draft_moc_package` tool) writes the
  review record for a change to Confluence: the change, the verdict, each
  check's arithmetic, the limits, the equipment history, the hash trail and an
  empty sign-off table. Written again, it updates the same page.
- **Agents:** a Rovo skill and three MCP tools (`check_change`,
  `explain_verdict`, `draft_moc_package`) that pass on the engine's verdict
  unchanged. A Rovo Studio agent built from the skill:
  [docs/ROVO-AGENT.md](docs/ROVO-AGENT.md).
- **Tests:** 166 engine, 456 Forge app and 212 independent Python verifier
  tests, plus shared vectors and a differential run between the two.

```bash
npm ci
npm test                       # engine + Forge app
npm run typecheck
pip install -r verification/requirements.txt
pytest -q verification         # independent Python verifiers
```

## The checks
| | Check | Question it answers |
|---|---|---|
| C1 | Replacement in kind | Is this really like-for-like, or does it need change management? |
| C2 | Pump shutoff pressure | Can the pump now push downstream equipment past its design pressure? |
| C3 | Setpoint ordering | Do operating, alarm, trip, relief set and design pressure still sit in the right order? |
| C4 | Temporary-change clock | Has a temporary change outlived its expiry? |
| C5 | Relief basis | Does the change create an overpressure case the relief study never covered? |
| C6 | Trapped-liquid thermal expansion | Can heated, blocked-in liquid overpressure a line? |

The physics behind each check, with derivations, assumptions and limits:
[docs/ENGINEERING-BASIS.md](docs/ENGINEERING-BASIS.md).

## Verified twice
Every check has an author and an independent verifier. The verifier re-derives
the formula and writes a separate implementation in Python. Both run the same
vectors in [`test-vectors/`](test-vectors/), and a differential test feeds both
thousands of random changes. All six checks have their Python verifier; C1,
C3 and C6 still have open questions for their authors, listed in
[verification/](verification/).

## Measured
On the invented 50-item demo plant, 40 invented MOC requests: the approval gate refuses 16 (9 BLOCK, 7 NEEDS_DATA), 16 go to MOC review and 8 pass.
The plant and the requests are made up for the demo, not taken from a site, so
this shows what the engine decides on a realistic mix, not a real-world rate.
Every change and its verdict: [docs/MEASURED.md](docs/MEASURED.md). CI reruns
it and fails if this page or that sentence drifts.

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
