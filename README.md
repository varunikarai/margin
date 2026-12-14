<p align="center">
  <img src="docs/img/hero.svg" width="100%" alt="Margin. The engineering check every plant change has to pass before Jira lets it through. On the right, Jira's Approve on 'P-101: replace impeller 240 mm → 260 mm': P-101 at shutoff reaches 10.80 barg, past E-101's 10.00 barg design pressure. H0 = 95 m × (260/240)² = 111.49 m; p = 1.5 barg + ρgH0 = 1.5 + 9.30 = 10.80 barg; 10.80 ≥ 10.00, C2 exceeded. BLOCK: Approve refused. The same impeller on P-102, rated 16 barg, goes through.">
</p>

<p align="center">
  <a href="https://github.com/varunikarai/margin/actions/workflows/ci.yml"><img src="https://github.com/varunikarai/margin/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <img src="https://img.shields.io/badge/Atlassian-Forge-0052CC?logo=atlassian&logoColor=white" alt="Atlassian Forge">
  <img src="https://img.shields.io/badge/Jira-workflow_validators-0052CC?logo=jira&logoColor=white" alt="Jira workflow validators">
  <img src="https://img.shields.io/badge/Rovo-agent_%2B_skill-6554C0" alt="Rovo agent and skill">
  <img src="https://img.shields.io/badge/MCP-5_tools-12355B" alt="MCP, 5 tools">
  <img src="https://img.shields.io/badge/Teamwork_Graph-equipment_history-12355B" alt="Teamwork Graph">
  <img src="https://img.shields.io/badge/red_team-0_of_120_got_past-2E7D32" alt="Red team: 0 of 120 attacks got past">
  <img src="https://img.shields.io/badge/Codegeist_2026-Specialized_Industries-F5A524" alt="Codegeist 2026, Specialized Industries">
</p>

<p align="center">
  <b>Judging?</b>
  <a href="JUDGES.md">JUDGES.md</a> ·
  <a href="#try-it-in-3-minutes">Try it in 3 minutes</a> ·
  <a href="apps/forge/INSTALL.md">Install</a> ·
  <a href="#measured">Measured results</a> ·
  <a href="#check-every-number">Re-run every number</a>
</p>

Ravi logs a bigger impeller on pump P-101 as like-for-like. Margin does the
arithmetic: at shutoff the pump can now reach **10.80 barg**, above the
**10.00 barg** design pressure of exchanger E-101, a case its relief study
never covered. **Jira refuses the change.** The same swap on P-102, whose
exchanger is rated 16 barg, goes through.

Margin is a Forge app for chemical plants that run Management of Change (MOC)
in Jira. A deterministic engine (checks C1 to C6, plus B7 for changes that
only fail together) answers **PASS**, **NEEDS_MOC**, **NEEDS_DATA** or
**BLOCK**, shows every step of its arithmetic, and Jira's *Approve* and
*Close* transitions are gated on it. No language model decides anything: the
Rovo agent and the MCP tools relay the engine's verdict unchanged.

> Built for Atlassian Codegeist 2026, Specialized Industries.
> **Status:** deployed to the development Jira site as app 9.10.0, built from
> main `3da480f` (2026-12-12); every screenshot below is from that site. Sample work item keys depend on the site, so this
> page names them by summary.

## The verdict, on the work item

<table>
<tr>
<td width="33%" valign="top"><b>BLOCK</b>: P-101, 240 → 260 mm<br><img src="docs/img/panel-block.png" alt="Margin panel on 'P-101: replace impeller 240 mm → 260 mm': BLOCK, approval refused. P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg. Next: do not approve; change the proposal or attach the vendor curve's shutoff head. Pressure path in red: P-101 BLOCK, impeller 260 mm, shutoff 10.80 barg (estimate), to E-101 EXCEEDED, design 10.00 barg, to PSV-101 BASIS INVALID, set 10.00 barg."></td>
<td width="33%" valign="top"><b>NEEDS_MOC</b>: P-102, same impeller<br><img src="docs/img/panel-needs-moc.png" alt="Margin panel on 'P-102: replace impeller 240 mm → 260 mm': NEEDS_MOC, may be approved. Not a replacement in kind; MOC review required. C2 10.80 barg < E-102 design pressure 16.00 barg. Pressure path all clear: P-102 PASS, shutoff 10.80 barg (estimate), to E-102 WITHIN, design 16.00 barg, to PSV-102, set 16.00 barg."></td>
<td width="33%" valign="top"><b>PASS</b>: P-101, same 240 mm, new supplier<br><img src="docs/img/panel-pass.png" alt="Margin panel on 'P-101: replacement impeller from a new supplier (240 mm, same spec)': PASS, may be approved. Within the limits checked. C2 9.42 barg < E-101 design pressure 10.00 barg. Pressure path all clear: P-101 PASS, impeller 240 mm, shutoff 9.42 barg, to E-101 WITHIN, design 10.00 barg, to PSV-101, set 10.00 barg."></td>
</tr>
</table>

**Same engine, same impeller, opposite verdicts.** The only input that differs
is the design pressure of the exchanger downstream.

| | P-101 → E-101 | P-102 → E-102 |
|---|---|---|
| Change | impeller 240 mm → 260 mm | impeller 240 mm → 260 mm |
| Shutoff head, affinity law | 95 m × (260/240)² = 111.49 m | 95 m × (260/240)² = 111.49 m |
| p at shutoff = 1.5 barg + ρgH₀ | **10.80 barg** | **10.80 barg** |
| Downstream design pressure | E-101: **10.00 barg** | E-102: **16.00 barg** |
| Verdict | **BLOCK**, *Approve* refused | **NEEDS_MOC**, *Approve* allowed (goes to MOC review) |

## How it decides

C2 asks whether a pump, with its outlet blocked, can now push the equipment
downstream past its design pressure. At zero flow the velocity terms of the
pump's energy balance vanish, so ([derivation](docs/ENGINEERING-BASIS.md#c2)):

$$
H_0' = H_0\left(\frac{D'}{D}\right)^2
\qquad\qquad
p_{max} = p_s + \rho\, g\, H_0'
$$

| Step | P-101, 240 mm → 260 mm | Source |
|---|---|---|
| Shutoff head on record, H₀ | 95 m at 240 mm | equipment register |
| New shutoff head, affinity law | 95 m × (260/240)² = **111.493 m** (an estimate: no vendor curve yet) | engine, C2 |
| ρgH₀′ | 850 kg/m³ × 9.81 m/s² × 111.493 m = 929 685 Pa = **9.2968 bar** | engine, C2 |
| Worst-case suction, p_s | 1.5 barg | equipment register |
| p_max | 1.5 + 9.2968 = **10.7968 barg** | engine, C2 |
| Limit | E-101 design pressure 10.00 barg | E-101 datasheet |
| Relief | PSV-101's basis does not list *blocked outlet from P-101* | C5 |
| **Verdict** | 10.80 ≥ 10.00 and no relief carries it: **BLOCK** | |

Three rules keep it honest:

- **An estimate near the limit is not called safe.** At 245 mm the same
  arithmetic gives 9.76 barg, below 10.00 but within 10% of it on an
  affinity-law estimate: **NEEDS_DATA**, and *Approve* refuses until the
  vendor curve is attached.
- **Real data replaces the estimate.** With the vendor's shutoff head for the
  260 mm impeller (100 m), p_max = 1.5 + 850 × 9.81 × 100 / 10⁵ =
  **9.84 barg**: below the limit but within 10% of it, so it goes to MOC
  review, which must confirm that head.
- **Missing data is never guessed.** No design pressure on record, an item not
  in the plant model, a value ten times off the record: NEEDS_DATA, with the
  missing value named.

<details>
<summary><b>Show the maths</b>: the panel prints every step, the formula version and each input's source</summary>
<br>
<img src="docs/img/show-the-maths.png" width="560" alt="C1 and C2 arithmetic for the P-101 260 mm change: H0 = 95 m x (260/240)^2 = 111.493 m, rho g H0 = 9.2968 bar, p_max = 10.7968 barg, exceeded">
</details>

## Two changes that only fail together

<img src="docs/img/together.svg" width="100%" alt="B7: on P-101, a 260 mm impeller on its vendor curve reaches 9.84 barg and raising the suction pressure from 1.5 to 1.9 barg reaches 9.82 barg; each is below E-101's 10.00 barg. With both in force, 1.9 + 8.34 = 10.24 barg, at or above 10.00: BLOCK.">

Each change can pass on its own and still exceed a limit with another one
already approved. On *Approve*, B7 runs C2, C3, C5 and C6 again with every
change approved and not yet closed on the same pressure path in force. Approve
the 260 mm vendor-curve impeller (9.84 barg), then try raising P-101's suction
from 1.5 to 1.9 barg (9.82 barg alone): Jira refuses it, names the approved
change, and shows **10.24 vs 10.00 barg**. In the other order, the impeller is
the one refused. B7 has no formula of its own: it builds the combined state
and runs the existing checks on it ([basis](docs/ENGINEERING-BASIS.md#b7)).

<table>
<tr>
<td width="50%" valign="top"><b>The panel</b> on the suction change, with the 260 mm impeller approved<br><img src="docs/img/panel-b7.png" alt="Margin panel on 'P-101: raise suction pressure 1.5 → 1.9 barg': BLOCK, approval refused. P-101 together with the approved impeller change: C2 10.24 barg ≥ E-101 design pressure 10.00 barg. Next: do not approve; alone it holds, with the other change approved it does not. Pressure path: P-101 PASS alone, shutoff 9.82 barg. Gauge 'Together with approved changes vs E-101 design pressure (B7)' EXCEEDED: 10.24 barg of 10.00 barg (102.4% of limit), over by 0.24 barg."></td>
<td width="50%" valign="top"><b>Jira refuses <i>Approve</i></b>, naming the approved change<br><img src="docs/img/approve-refused-together.png" alt="Jira 'Transition failed' message: Refused by Margin: P-101's change passes alone, but together with the approved impeller change it exceeds E-101 design pressure, 10.24 barg against 10.00 barg. Do not approve both. Followed by the B7 trace: C2 on P-101, each change PASS alone, BLOCK together; H0 100.000 m from the vendor curve for 260 mm."></td>
</tr>
</table>

## Try it in 3 minutes

Once Margin is installed (install from [apps/forge/INSTALL.md](apps/forge/INSTALL.md):
about 3 minutes, then 1 to 2 minutes while setup creates the **Plant Changes**
project, its MOC workflow and eight sample changes):

1. Open **Plant Changes** and the work item *P-101: replace impeller 240 mm →
   260 mm*. The Margin panel already shows **BLOCK** and the arithmetic.
2. Move it to *Technical review*, then *Hazard review*, then choose
   **Approve**. Jira refuses it: 10.80 barg at shutoff against E-101's
   10.00 barg.
3. Do the same with *P-102: replace impeller 240 mm → 260 mm*. It goes
   through.
4. Approve *P-101: 260 mm impeller, vendor curve attached* (9.84 barg), then
   try *P-101: raise suction pressure 1.5 → 1.9 barg*. Refused together:
   10.24 barg.

The full path (all eight sample verdicts, the history and replay, the MOC
package, the agents, removing the sample) is in [JUDGES.md](JUDGES.md).

**No Jira site?** The playground runs the same engine in one static page,
in the browser, with no server and no network calls:
`npm ci && npm run playground`, then http://localhost:5180. Drag P-101's
impeller: 240 mm is PASS, 240.5 to 248.5 mm NEEDS_DATA, 249 mm and up BLOCK.

## What it looks like

**The plant map.** The pressure path the change puts load on, drawn from the
engine's own trace: red where it fails, every node with its numbers and its
sources.

<img src="docs/img/plant-map-block.png" width="640" alt="Margin plant map on P-101 260 mm: P-101 BLOCK, shutoff 10.80 barg (estimate), to E-101 EXCEEDED, design 10.00 barg, to PSV-101 BASIS INVALID, set 10.00 barg, all red; under it 'P-101 at shutoff can reach 10.80 barg (estimate); E-101 is rated 10.00 barg' and E-101.designPressure 10 barg, datasheet, nameplate">

<table>
<tr>
<td width="50%"><b>P-102, all clear.</b> Its relief valve read only from the register.<br><img src="docs/img/plant-map-pass.png" alt="Plant map for P-102 with a 260 mm impeller: every node within its limit"></td>
<td width="50%"><b>P-101 at 245 mm: NEEDS_DATA.</b> Too close to confirm on an estimate.<br><img src="docs/img/plant-map-needs-data.png" alt="Plant map for P-101 with a 245 mm impeller: 9.76 barg, not confirmed, a vendor curve is needed"></td>
</tr>
</table>

**The Rovo agent.** *Margin MOC reviewer* reviews the work item it is open
on and relays the verdict and every arithmetic line as the engine gave them.
It refuses any work item outside the MOC project, and approves, moves and
assigns nothing.

<img src="docs/img/agents/11-reviewer-moc13-block.jpg" width="640" alt="Margin MOC reviewer in Rovo beside the P-101 260 mm work item: BLOCK, approval may not proceed, with the C2 and C5 arithmetic lines as returned by the engine">

<details>
<summary><b>More screens</b>: MOC package in Confluence, plant explorer, register admin page, JQL search, playground</summary>
<br>

**The MOC package.** One button (or the `draft_moc_package` tool) writes the
review record to Confluence: the change, the verdict, each check's arithmetic,
the limits, the equipment history from the Teamwork Graph, the hash trail and
an empty sign-off table.

<img src="docs/img/agents/7-package-page-history.jpg" width="640" alt="MOC package page in Confluence for the P-101 change, with the verdict, arithmetic and equipment history">

**The plant explorer.** Every change in the project, its verdict computed now,
whether its approval still holds, and the overdue temporary changes flagged
by the daily C4 clock.

<img src="docs/img/plant-explorer.png" width="760" alt="Margin plant explorer, all 13 work items. Verdicts now: 4 BLOCK, 1 NEEDS_DATA, 2 NEEDS_MOC, 1 PASS. Rows: the P-101 260 mm impeller BLOCK, not approved; the E-101 temporary hose bypass BLOCK and overdue, flagged by the daily C4 clock; L-101 isolation valves BLOCK; the P-101 suction change BLOCK, approved on older plant data; P-101 at 245 mm NEEDS_DATA">

**The register admin page.** The equipment register every check reads, a CSV
check and import, and the sample data, which can be removed and re-created.

<img src="docs/img/admin-register.png" width="560" alt="Margin equipment register admin page: demo plant in use (50 items), so Import is off and Check shows what an import would change; a CSV box with the columns tag, kind, name, field, value, unit, source, ref; import history; and the sample data list of ten work items with buttons Remove sample data, Re-create sample data and Refresh">

**Search the verdicts with JQL.** `issue.property[margin].verdict = BLOCK`, or
the short names `marginVerdict`, `marginFailingCheck`, `marginApprovalHolds`
and `marginOverdue`.

<img src="docs/img/agents/8-jql-verdict-block.jpg" width="640" alt="Jira search with JQL marginVerdict = BLOCK listing the refused changes">

**The playground**, no install:
[NEEDS_DATA](docs/img/playground-pump-needs-data-light.png),
[BLOCK, dark](docs/img/playground-pump-block-dark.png),
[L-101 closed in](docs/img/playground-line-block-light.png).
</details>

## The MOC workflow

Setup puts the project on a management-of-change lifecycle modelled on OSHA
29 CFR 1910.119(l), with a status for the pre-startup safety review of
1910.119(i). Margin gates two transitions.

```mermaid
flowchart LR
    D[Draft] --> TR[Technical<br/>review] --> HR[Hazard<br/>review]
    HR ==>|"Approve<br/>Margin gate"| AP[Approved]
    AP --> IM["Implemented<br/>(PSSR)"]
    IM ==>|"Close<br/>Margin gate"| CL[Closed]
    IM -->|"Close: temporary<br/>change removed"| CL
    IM -.->|"Extend:<br/>new review"| TR
    classDef gate fill:#FFF4E0,stroke:#F5A524,stroke-width:2px,color:#12355B
    class AP,CL gate
```

*Return to draft* from either review or from Approved, *Reject* from either
review, and *Reopen* from Rejected complete the workflow.

## The gate

```mermaid
flowchart TD
    A([Approve]) --> V[Workflow validator reads<br/>the change on the work item]
    V --> E{{Engine: C1 to C6<br/>pure evaluate}}
    E -->|BLOCK or NEEDS_DATA| R1[Refused, with the arithmetic]
    E -->|PASS or NEEDS_MOC| J{{B7: run again with every<br/>approved change on the<br/>same pressure path in force}}
    J -->|worst run BLOCK or NEEDS_DATA| R2[Refused, names the<br/>approved change]
    J -->|still PASS or NEEDS_MOC| OK[Approved]
    V -.->|any error| R3[Refused: fails closed]
    R1 & R2 & OK --> H[(Verdict history:<br/>inputs, hashes, versions)]

    C([Close]) --> T{{C4: temporary change<br/>past its approved end?}}
    T -->|yes| R4[Refused until removed<br/>or extended through review]
    T -->|no| S{{Change or plant data<br/>changed since approval,<br/>and refused now?}}
    S -->|yes| R5[Refused: back through Approve]
    S -->|no| CL[Closed]
```

## Architecture

One pure engine, and every surface calls it the same way, through `checkRaw`
(parse, evaluate, word the verdict). Given the same change, plant data and
time, the validator, the panel, Rovo and MCP give the same verdict.

```mermaid
flowchart LR
  subgraph Jira
    WV[Workflow validators<br/>Approve, Close]
    PN[Issue panel<br/>and context panel]
    GP[Plant explorer<br/>global page]
    AP[Register<br/>admin page]
    CL[Daily C4 clock<br/>scheduled trigger]
  end
  subgraph Agents
    RV[Rovo agent<br/>and skill]
    MCP[MCP tools]
  end
  WV & PN & GP & CL & RV & MCP --> CK[checkRaw]
  PS[(Plant data<br/>demo plant or<br/>Forge SQL register)] --> CK
  AP -->|CSV import| PS
  CK --> E{{Engine<br/>evaluate, pure}}
  E --> AS[Assessment<br/>verdict, limits,<br/>arithmetic]
  AS --> H[(Verdict history<br/>app properties)]
  AS --> IX[(Issue property<br/>indexed for JQL)]
  AS --> PKG[MOC package<br/>Confluence page]
  TWG[Teamwork Graph<br/>equipment history] --> PN & PKG
  classDef core fill:#12355B,stroke:#12355B,color:#FFFFFF
  class E core
```

The full diagram, where every piece of data lives and who acts as whom:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Built on Atlassian

| Platform piece | What Margin does with it |
|---|---|
| **Forge** | The whole app: `jira:workflowValidator` on *Approve* and *Close*, issue panel and context panel, admin page, global page, Forge SQL for the equipment register, KVS, a queue for setup, a scheduled trigger for the daily C4 clock, the Custom Entity Store |
| **Jira workflows** | Setup creates the Margin MOC workflow and puts the sample project on it, so the gate is in the transition itself, not in a button someone can skip |
| **JQL** | `jira:entityProperty` indexes the latest verdict: `marginVerdict`, `marginFailingCheck`, `marginApprovalHolds`, `marginOverdue` ([fields](docs/ROVO-AGENT.md#search-the-verdicts-with-jql)) |
| **Rovo agent** | *Margin MOC reviewer*, in Rovo chat and beside any MOC work item, and assignable to a work item; six actions, including `post_verdict_comment` as the person who asked ([checked on the development site](docs/ROVO-AGENT.md)) |
| **Rovo skill** | `review-plant-change`: which tool to call for what ([SKILL.md](apps/forge/skills/review-plant-change/SKILL.md)) |
| **MCP** | `rovo:mcp` exposes five tools: `check_change`, `check_pressure_change`, `check_line_change`, `explain_verdict`, `draft_moc_package`. MOC keys only, verdicts unchanged ([connect a client](apps/forge/INSTALL.md#4-let-mcp-clients-use-margin-optional)) |
| **Teamwork Graph** | The equipment's past incidents, other changes and datasheet page, read as the viewing user, under the verdict and in the MOC package ([queries](docs/TEAMWORK-GRAPH.md)) |
| **Confluence** | One datasheet page per item of equipment, and the MOC package page per change |
| **Marketplace-ready** | A separate listing app id with its logo, banner and screenshots ([apps/forge/listing](apps/forge/listing/README.md)), a [privacy policy](PRIVACY.md), [support](SUPPORT.md), and sample data that can be removed and re-created from the admin page |

## Measured

Every number here is produced by a command in this repository
([which one](#check-every-number)). CI fails if the benchmark or the demo
plant sentence below drifts from what its command gives.

**Red team.** 120 attacks across 8 categories, 0 got past. Each attack runs
against the real approval validator, close validator and tool handlers, with
only Jira REST, Forge storage and the plant source replaced by an in-memory
site: prompt injection in every text field, forged verdicts and properties,
near-miss field names and unit tricks, other projects' keys, edits after
approval, two changes that fail together hidden in either order, and Unicode
lookalike tags. 0 of 120 means these attacks failed, not that none can
succeed: the team that built the gate wrote them. 15 got past on an earlier
main and were fixed in PRs 187, 190, 191 and 192
([every category and every fix](docs/MEASURED.md#red-team)).

**Benchmark against naive gates.**

Benchmark, 42 pre-registered cases (7 from public incident reports): false approvals 16 of 17 for a status-only gate, 14 for a checklist gate, 1 for Margin; Margin refused 1 of 17 safe changes.

| Gate | False approvals (of 17 that must be refused) | Let through without data (of 8) | False refusals (of 17 safe) |
|---|---|---|---|
| Status-only: an approver is named | 16 | 8 | 0 |
| Checklist: no required field is blank | 14 | 7 | 1 |
| **Margin** | **1** | **0** | **1** |

The expected verdicts were set by the process-safety owner and committed
before any gate existed. Margin's one false approval is PUB-03, the occupied
trailer at BP Texas City: C4 sees a temporary change inside its approved
period and passes it; siting is not a check Margin has. Its one false refusal
is CON-10, a larger impeller on a pump whose relief valve is sized for the
old one: the expected answer is review, and Margin asks for the new
impeller's flow first, because the flow on record is the old curve's and a
larger impeller only adds to it (C5-1.1.0). Every case and miss:
[benchmark/RESULTS.md](benchmark/RESULTS.md).

**The demo plant.**

On the invented 50-item demo plant, 40 invented MOC requests: the approval gate refuses 16 (9 BLOCK, 7 NEEDS_DATA), 16 go to MOC review and 8 pass.

The plant and the requests are made up for the demo, so this shows what the
engine decides on a realistic mix, not a real-world rate. Every change and
its verdict: [docs/MEASURED.md](docs/MEASURED.md).

**Tests.** 413 engine, 1,056 Forge app and 373 independent Python verifier
tests, plus the playground's 25 and the benchmark's 11. Every check has a
second implementation in Python, written from the engineering basis; both run the
shared vectors in [`test-vectors/`](test-vectors/), and a differential test
feeds both 3,000 random changes per check (2,000 random sets of open changes
for B7). The known disagreements, the open questions and the rules still
waiting for a sign-off are listed in [verification/](verification/).

## The checks

| | Check | Question it answers |
|---|---|---|
| C1 | Replacement in kind | Is this really like-for-like, or does it need change management? |
| C2 | Pump shutoff pressure | Can the pump now push downstream equipment past its design pressure, with no relief valve sized for it? |
| C3 | Setpoint ordering | Do operating, alarm, trip, relief set and design pressure still sit in the right order? |
| C4 | Temporary-change clock | Has a temporary change outlived its approved end? |
| C5 | Relief basis | Does the change create an overpressure case the relief study never covered? |
| C6 | Trapped-liquid thermal expansion | Can heated, blocked-in liquid overpressure a line or exchanger shell? |
| B7 | Changes together | With every approved change on the same pressure path in force, does C2, C3, C5 or C6 still pass? |
| | Input guard | Is a value ten times or more off the record (kg/m³ typed as specific gravity, psi as barg)? |

The physics behind each check, with derivations, assumptions, limits and
sources: [docs/ENGINEERING-BASIS.md](docs/ENGINEERING-BASIS.md). Where the
checks cover OSHA 1910.119(l) and the OSHA 3918 refinery findings, and where
they are partial (C3 asks for a transmitter's setpoint on the item it
protects; C5 has no MAWP or set-pressure rule and covers a pump's blocked
outlet only): [what the checks cover](docs/ENGINEERING-BASIS.md#coverage).

<details>
<summary><b>Everything that works today</b></summary>

- **Engine:** typed physical units (adding a pressure to a length is an
  error), a pure `evaluate(change, plant)` and checks C1 to C6, with B7 and
  the input guard. Every result carries its inputs, units, sources and each
  arithmetic step.
- **MOC workflow:** setup creates the lifecycle above and puts the sample
  project on it. It checks the engineering of a change; the rest of what (l)
  asks, such as updating procedures and training, stays with the site.
- **Approval gate:** a workflow validator on *Approve* refuses a BLOCK or
  NEEDS_DATA change, and a change B7 refuses together with an approved one,
  and shows the arithmetic. It fails closed. On *Close*, a temporary change
  past its approved end (C4) is refused until someone records a decision:
  removed, or extended through a new review. Close also refuses a change that
  would now be refused when the plant data (a register import) or the change
  itself has changed since its approval: it goes back through Approve first.
- **Panel:** the verdict on every MOC work item, a gauge for each limit with
  a one-line explanation of barg, pump shutoff pressure and design pressure,
  what to do next, a form to propose a change (a value ten times off its
  design value gets "Check the unit", and *Approve* refuses it until the value
  or the register is corrected), the verdict history, and "show the maths":
  for each check the arithmetic, the formula and its version, every input
  with its unit, source and reference, enough to redo it by hand.
- **Plant map:** above the gauges, the pressure path the change puts load on:
  the pump, its discharge line, the items it feeds and the relief valve that
  protects each, drawn from the engine's trace and the register's topology.
  Each node carries its tag, its decision in words (EXCEEDED, WITHIN, NOT
  CONFIRMED, MOC REVIEW, NO DATA, BASIS INVALID) and its numbers; the failing
  chain is red.
- **Plant explorer:** one Jira page lists the work items in the MOC project
  (the newest 200) with the verdict computed now, the limit it is read by and
  whether its approval still holds, filtered to open, refused or overdue
  temporary changes. Choosing a change draws its pressure path. It records
  nothing.
- **Daily C4 clock:** once a day Margin runs C4 on the open temporary changes
  and flags the overdue ones; the explorer and the panel show the flag. The
  same run refreshes each open item's searchable verdict.
- **Search with JQL:** the latest verdict on each work item is copied to the
  indexed issue property `margin`. It is an index, not the record: the
  verdict history stays the record.
- **Your own plant data:** an admin page imports the equipment register as
  CSV into Forge SQL (one row per value, checked line by line, all or
  nothing). Before import it lists any value that would move ten times or
  more, any liquid property outside the usual range, and any alarm, trip or
  relief value a check reads that the import would leave out. The sample data
  can be removed and re-created from the same page.
- **Equipment history:** past incidents, other changes and the datasheet
  page, read from the Teamwork Graph as the person viewing the item.
- **Verdict history:** every run on a work item (validator, panel, Rovo or
  MCP, MOC package) is stored with its inputs and hashes, and can be replayed.
- **MOC package:** one button writes the review record to Confluence; written
  again, it updates the same page.
- **Agents:** a Rovo agent, a Rovo skill and five MCP tools that pass on the
  engine's verdict unchanged. Every tool takes a work item key from the MOC
  project only and refuses any other key before reading anything. The checks
  refuse a value ten times or more off the record, a field the equipment does
  not have, a near-miss field name, and a permanent change given only as text.
- **Playground:** one static page (`apps/playground`, a single file) runs the
  same engine and check path on the demo plant in the browser.
</details>

<a id="check-every-number"></a>
<details>
<summary><b>How to check every number on this page</b></summary>
<br>

After `npm ci` at the root:

| Number | Kind | Check it with |
|---|---|---|
| 10.80 barg (P-101 at shutoff with a 260 mm impeller) | calculated: an affinity-law estimate, 95 m × (260/240)² = 111.493 m, then 1.5 barg + 850 kg/m³ × 9.81 m/s² × 111.493 m = 10.7968 barg | `cd apps/forge && npx vitest run test/core.test.ts` (asserts 10.7968 and the wording); the panel's "show the maths" prints every step |
| 9.84, 9.82 and 10.24 barg (B7), 9.76 barg (245 mm) | calculated from the sample changes | `npm run demo:verdicts --workspace @margin/forge -- 2026-12-11` prints each verdict and the joint one |
| 10.00 and 16 barg (E-101, E-102 design pressures), 95 m, 1.5 barg, 850 kg/m³ | invented demo data | `demo-plant/plant.json`, generated by `python3 demo-plant/build_plant.py` (CI fails if the two differ) |
| 40 requests: 16 refused (9 BLOCK, 7 NEEDS_DATA), 16 to MOC review, 8 pass | measured on invented data, not a real-world rate | `node --experimental-strip-types --no-warnings demo-plant/measure.ts --check` (fails if [docs/MEASURED.md](docs/MEASURED.md) or the sentence under "Measured" drifts) |
| Benchmark: false approvals 16 / 14 / 1 of 17; Margin 1 false refusal of 17 safe (CON-10) | measured on 42 pre-registered cases, 35 constructed and 7 rebuilt from public reports with assumed values marked; not a real-world rate | `npm run benchmark -- --check` (fails if [benchmark/RESULTS.md](benchmark/RESULTS.md) or the sentence under "Measured" drifts) |
| Red team: 120 attacks across 8 categories, 0 got past | measured on an in-memory site against the real validators and tools | `npm run redteam` (fails if the line in [docs/MEASURED.md](docs/MEASURED.md#red-team) drifts) |
| Mutation testing: 1,348 of 1,411 planted bugs caught in the engine, 443 of 467 in the approval gate | measured | `npm run mutation` and `npm run mutation -- --gate` (about 20 and 10 minutes on 10 cores); what is left is listed in [docs/MEASURED.md](docs/MEASURED.md#mutation-testing) |
| Test counts | measured on 2026-12-12 | `npm test` prints the engine, Forge app, playground and benchmark counts; `pytest -q verification` the Python count. CI runs all of them on every PR |
| 3,000 and 2,000 random cases per differential test | a parameter in the tests | `N_CASES` in `verification/test_*_differential.py` |
| Newest 200 work items (plant explorer, daily clock) | a limit in the code | `MAX_ITEMS` in `apps/forge/backend/project.ts` |
| App version 9.10.0 on the development site | as deployed, 2026-12-12, built from main `3da480f` | not reproducible from a clone: `forge deploy` prints it for the deployer |

```bash
npm ci
npm test                       # engine, Forge app, playground, benchmark
npm run typecheck
npm run redteam
npm run benchmark -- --check
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest -q verification         # independent Python verifiers
```

Node 22 or newer (`.nvmrc`) and Python 3.12 or newer. Run `npm ci` before
`pytest`: the differential tests call the engine through Node and are skipped
without it.
</details>

## Repository

| Path | What |
|---|---|
| [`packages/engine`](packages/engine) | Engine: contracts, units, checks |
| [`apps/forge`](apps/forge) | Atlassian Forge app ([install](apps/forge/INSTALL.md)) |
| [`apps/playground`](apps/playground) | The engine in one static page |
| [`verification`](verification) | Independent Python verifiers |
| [`test-vectors`](test-vectors) | Shared test vectors |
| [`demo-plant`](demo-plant) | The 50-item demo plant, its generator, 40 demo changes and the measurement |
| [`benchmark`](benchmark) | 42 pre-registered cases against three gates |
| [`docs`](docs) | [Engineering basis](docs/ENGINEERING-BASIS.md), [architecture](docs/ARCHITECTURE.md), [Rovo agent](docs/ROVO-AGENT.md), [Teamwork Graph queries](docs/TEAMWORK-GRAPH.md), [measured results](docs/MEASURED.md) |

Privacy: [PRIVACY.md](PRIVACY.md). Help: [SUPPORT.md](SUPPORT.md).

## Team

Aeshvarya Awasthi (Chemical Engineering) and Varunika Rai (Engineering
Physics), IIT Jodhpur.
