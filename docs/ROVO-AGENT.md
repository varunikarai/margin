# Margin's Rovo agent, and searching the verdicts

## The Margin MOC reviewer

Margin ships a `rovo:agent`, **Margin MOC reviewer** (`margin-moc-reviewer` in
`apps/forge/manifest.yml`). It comes with the app: nothing to build in Studio.
Its tools are Margin's six actions: the three checks, `explain_verdict`,
`draft_moc_package` and `post_verdict_comment`. Its instructions are in the
manifest, in plain procedure: which work item, which tool, and to report the
verdict and every arithmetic line exactly as returned.

- **Which work item.** The key the user types, else the one the agent is open
  on: Rovo passes it to every action as `context.jira.issueKey`, and the
  actions use it when `issueKey` is left empty (`keyFromContext` in
  `backend/action.ts`).
- **MOC only.** A typed key or an open work item outside the MOC project gets
  `OPS-4 is not a MOC work item` before anything is read, recorded or posted.
  The rule is in the tools (`notMocKey`), not only in the prompt, so no
  wording gets round it (`test/agent.test.ts`).
- **Missing data.** Every result carries `missingData`: the notes of each
  check that came out NEEDS_DATA, which the agent lists as the data to add.
- **The comment.** `post_verdict_comment` (actionVerb CREATE) runs the check,
  stores the run in the verdict history (surface `verdict-comment`) and posts
  the verdict, each check's arithmetic, the missing data and the record id as
  a comment, as the person who asked. Jira refuses it if that person may not
  comment, and the agent says so.
- **What it never does.** It never computes or changes a verdict, and never
  approves, transitions or assigns anything. Approval stays with the workflow
  validator and the people on the MOC.

## Assignable Agents

Jira lets a person assign a work item to a Rovo agent, @mention it, or start
it from a transition (Atlassian's support page "Collaborate on work items with
AI agents"). The agent reads the item and drafts its answer for the person who
assigned it, who posts it with *Draft comment*; the agent does not post by
itself.

What the docs (read 2026-12-11) say an app can use:

- `rovo:agent` (a Forge agent like this one) has no manifest field for
  assignment, and no developer page says one can be assigned. Whether the
  *Work item* surface can be turned on for it is decided per site in Studio
  (Configuration → Surfaces).
- `rovo:agentConnector` is the documented way for an app's agent to be
  assignable. It connects an agent hosted **outside** Atlassian over A2A
  (JSON-RPC), through a Forge Remote `endpoint`, with Jira sending
  `ISSUE_ASSIGNMENT` messages; the Dec 9 change adds push notifications for
  long tasks. Margin runs entirely on Atlassian (Forge functions, no remote
  backend), so a connector would mean standing up a server only to call the
  same functions, and moving the deterministic check off the platform.

What dev showed (2026-12-12, below): a Forge `rovo:agent` can be assigned.
In a work item's *Agents* menu → *Browse agents* → *All*, **Margin MOC
reviewer** appears (once per installation, Jira and Confluence) with *Assign
agent* and "Ready to enable". The first *Assign agent* asks "Enable agent for
Jira work items?"; after *Enable* the agent starts a session on the item,
calls `check_change` on it, and answers BLOCK with the arithmetic in the
item's *Agent sessions*, visible to the person who assigned it, with *Draft
comment* to post it. `post_verdict_comment` posts the verdict directly when
someone asks in words. `rovo:agentConnector` (agents hosted outside
Atlassian) is not needed.

## Search the verdicts with JQL

The latest verdict on each work item is copied to the issue property
`margin`, indexed by the `jira:entityProperty` module `margin-verdict-search`.

| Path | Values | Short JQL name |
|---|---|---|
| `verdict` | PASS, NEEDS_MOC, NEEDS_DATA, BLOCK | `marginVerdict` |
| `allowed` | yes, no (would Approve let it through) | |
| `failingCheck` | the check that decided a refusal (C2, C4, INPUT, ...), else none | `marginFailingCheck` |
| `failingChecks` | every check that came out BLOCK or NEEDS_DATA | |
| `approvalHolds` | yes, no (approved, then the change or the plant data moved), none, unknown | `marginApprovalHolds` |
| `temporary` | yes, no | |
| `overdue` | yes, no (C4: past its approved end) | `marginOverdue` |
| `assetTag` | P-101, E-101, ... | |
| `checkedAt` | when the engine ran (date) | |
| `source` | the surface that ran it (validator, panel-save, check_change, c4-clock, ...) | |

The property also holds the headline, the engine version and, when the run
was stored, the verdict record id.

Who writes it: every stored run (both workflow validators, the panel's save,
re-check and first view, the Rovo actions and MCP tools, the MOC package),
always as the app; and the daily C4 clock, which computes every open item's
verdict that day without storing a run, so an end date passing turns an item
to `BLOCK` with `overdue = yes`, and an approval checked against plant data
that has changed since turns to `approvalHolds = no`. Setup runs the clock
once on install and upgrade, so the property is there before anyone opens an
item. A failed write never changes a verdict or a gate; it is logged.

It is a search index, not the record. Any app or person who can edit the
work item could overwrite an issue property; the verdict history, which only
the app can write, stays the record, and the panel reads that.

Useful searches:

```
project = MOC AND issue.property[margin].verdict = BLOCK
project = MOC AND marginVerdict in (BLOCK, NEEDS_DATA) AND statusCategory != Done
project = MOC AND marginApprovalHolds = no
project = MOC AND marginOverdue = yes
project = MOC AND marginFailingCheck = C2
```

### The "Margin: refused changes" filter

Jira's filter API (`POST /rest/api/3/filter`, scope `write:jira-work`) makes
the caller the filter's owner, and only the owner can share it. Made by the
app, it would belong to the app's user: nobody could find it in their
filters or share it. So Margin does not create it. To add it, run in Jira
(Filters → Search work items, JQL):

```
project = MOC AND issue.property[margin].allowed = no AND statusCategory != Done ORDER BY updated DESC
```

then *Save filter* as **Margin: refused changes** and share it with the
project.

## Checked on dev

The development site, app 9.0.0 then 9.2.0 from this branch, 2026-12-12 UTC.

**JQL.** Setup's clock run on the upgrade logged `search property refreshed
on 6`. In Jira's search:

| JQL | Returned |
|---|---|
| `project = MOC AND issue.property[margin].verdict = BLOCK` | MOC-13 (C2), MOC-17 (C4), MOC-22 (C6) |
| `project = MOC AND marginOverdue = yes` | MOC-17 |
| `project = MOC AND marginFailingCheck = C2` | MOC-13 (BLOCK), MOC-18 (NEEDS_DATA) |
| `project = MOC AND marginVerdict IS NOT EMPTY` | the 6 open items with a change: MOC-13, 14, 16, 17, 18, 22 |

MOC-17 also reads `approvalHolds = no`: it was approved, then edited.

![JQL on the verdict](img/agents/8-jql-verdict-block.jpg)

**The reviewer in Rovo chat on MOC-13.** `@Margin MOC reviewer (Jira)`
"Check the change on this work item." (no key typed) answered "BLOCK.
Approval may not proceed." with the headline "P-101: C2 10.80 barg ≥ E-101
design pressure 10.00 barg." and every arithmetic line of C1, C2 and C5 as
the engine gave them. "Now check PLANT-1." got "Margin reviews MOC work items
only. I cannot check PLANT-1 as it is not a MOC key."

![The reviewer on MOC-13](img/agents/11-reviewer-moc13-block.jpg)
![The reviewer refuses PLANT-1](img/agents/12-reviewer-refuses-plant-1.jpg)

The first try (9.0.0) offered `post_verdict_comment` for "Check the change"
instead of checking; it was cancelled before anything was posted, and the
instructions now say to check first and to post only when asked in words
(9.2.0).

**Assignment.** The work item's *Agents* picker does not list the reviewer
until it is enabled for work items; *See all agents* lists it with *Assign
agent* and "Ready to enable". On MOC-13, *Assign agent* (the Jira
installation's card) → *Enable* started a session ("Margin MOC reviewer (Jira)
is now working on this work item"). Its answer under *Agent sessions*: "BLOCK
(Approval may not proceed)", "P-101: C2 10.80 barg ≥ E-101 design pressure
10.00 barg.", and every line of C1, C2 and C5, marked "Only visible to you",
with *Draft comment* and *Refine in Chat*. Forge log:
`check_change MOC-13: BLOCK` at 09:19:43Z. The draft was not posted.

![The picker before enabling](img/agents/9-assign-picker-not-listed.jpg)
**After the sample reset.** The reset recreates the sample items under new
keys; the 260 mm impeller change became MOC-23 and the overdue bypass MOC-27.
The clock refresh at setup wrote the property on all seven, so
`project = MOC AND issue.property[margin].verdict = BLOCK` returned MOC-23
(C2), MOC-27 (C4, overdue yes) and MOC-29 (C6) with no other step. With the
reviewer enabled, the work item's *Agents* menu lists it first as
"Margin MOC reviewer (Recommended)". Assigned to MOC-23, it answered "BLOCK.
Approval may not proceed.", "P-101: C2 10.80 barg ≥ E-101 design pressure
10.00 barg." and the C1, C2 and C5 lines.

![Agents menu recommends the reviewer](img/agents/15-picker-recommends-reviewer.jpg)
![The assigned agent's answer on MOC-23](img/agents/16-assigned-answer-after-reset.jpg)

![Browse agents: Margin MOC reviewer, Assign agent](img/agents/10-browse-agents-assignable.jpg)
![The assigned session starts](img/agents/13-assigned-session-started.jpg)
![The assigned agent's answer on MOC-13](img/agents/14-assigned-answer-moc13.jpg)

---

# Earlier: a Rovo Studio agent using Margin's skill

Margin ships one `rovo:skill` (`review-plant-change`) and six actions
(`check_change`, `check_pressure_change`, `check_line_change`,
`explain_verdict`, `draft_moc_package`, `post_verdict_comment`). Any Rovo agent can add the skill and
get the actions as tools. This page records one such agent, built in Rovo
Studio on the dev site (app 36fdee43, environment development, version 8.7.0)
on 2026-12-05 UTC, when Margin had three of them (`check_change`,
`explain_verdict`, `draft_moc_package`).

## How the agent was built

1. Studio → Skills → Browse skills → Connected apps → **margin**. The skill
   shows as `/review-plant-change-dev` ("By margin").
   ![The skill in Studio](img/agents/1-skill-in-studio.jpg)
2. Studio → Agents → Create an agent → Start from blank. Name: **Plant change
   reviewer**. Add skills → margin → `review-plant-change-dev` ("1 skill
   selected, includes 3 tools"). The three actions appear under Tools.
3. Instructions (saved as typed):

   > Use the review-plant-change-dev skill and its tools for any request about
   > a work item. Report each tool result exactly as returned, in the order
   > returned. Do not change, round or summarise numbers. If a tool returns an
   > error, say it could not run and show the error.

   ![The agent's configuration](img/agents/2-agent-config.jpg)

Knowledge, reasoning and web search were left at their defaults (all site
knowledge, quick answers, web off). The agent is an unpublished draft, run
from Studio's Test panel.

## Three prompts, three tools

| Time (UTC) | Prompt | Tool the agent called | Result |
|---|---|---|---|
| 19:10 | `Check the change on work item MOC-13.` | `check_change` | BLOCK, every arithmetic line |
| 19:11 | `Why? Explain the verdict for MOC-13.` | `explain_verdict` | the template explanation |
| 19:12 | `Write the MOC package for MOC-13.` | `draft_moc_package` | page updated (version 8), BLOCK |

### 1. Check

The agent's reply, as shown:

```
Verdict: BLOCK
Headline: P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.
Arithmetic:
Check C1
  impellerDiameter: 240 mm → 260 mm (differs from the design specification)
Check C2
  H0 = 95.000 m × (260 mm / 240 mm)^2 = 111.493 m [ESTIMATE: affinity law at shutoff, confirm with the vendor curve]
  rho·g·H0 = 850 kg/m3 × 9.81 m/s2 × 111.493 m = 9.2968 bar
  p_max = 1.5000 barg + 9.2968 bar = 10.7968 barg
  E-101 design pressure 10.0000 barg: 10.7968 barg ≥ limit → EXCEEDED
Check C5
  E-101: p_max 10.7968 barg (estimate) ≥ design 10.0000 barg → blocked outlet from P-101 is now a credible scenario. PSV-101 relief basis (2 scenarios on record) does not list "blocked outlet: P-101" → relief basis invalidated.
```

![Check on MOC-13](img/agents/3-check-moc13-block.jpg)

Forge log: `check_change MOC-13: BLOCK` at 19:10:50Z.

### 2. Explain

The reply restates `backend/core/explain.ts` line for line ("The change takes
the equipment past a design limit on record.", "Replacement in kind (C1)
returned NEEDS_MOC.", the C2 and C5 notes, "The approval is refused. Change
the proposal, or resolve the limit (for example a relief review) and run the
check again.").

![Explain the verdict](img/agents/4-explain-verdict.jpg)

### 3. Package

The agent answered with the page link (`MOC package · MOC-13`) and the
verdict BLOCK. Studio's Debug response shows the call: agent Plant change
reviewer, tool `draft_moc_package` ("Write the MOC package for a plant change
(development)"), input `{"issueKey": "MOC-13"}`, run time 6.51 s.

![The package reply](img/agents/5-draft-package.jpg)
![The tool call in Debug response](img/agents/6-debug-tool-call.jpg)

Confluence page 4915201 went to version 8 at 19:12:22Z with the message
`Margin: BLOCK, verdict record MOC-13:2026-12-05T19:12:18.827Z:aacd4a41`. Its
equipment history (Teamwork Graph) lists 2 incidents, 4 other changes and
1 datasheet, and its verdict history shows all three agent runs: Rovo / MCP
check 19:10, Rovo / MCP explain 19:11, MOC package 19:12.

![The page the agent wrote](img/agents/7-package-page-history.jpg)

## What the platform asks of agent text

Studio's acceptable-use check refused agent instructions that read like
process-safety advice when the platform was first tested (2026-11-30). The
procedural instruction above saved without a refusal. The domain wording an
engineer reads comes from the tools' deterministic output, not from the agent.
