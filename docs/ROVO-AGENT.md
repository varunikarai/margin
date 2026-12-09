# A Rovo Studio agent using Margin's skill

Margin ships one `rovo:skill` (`review-plant-change`) and five actions
(`check_change`, `check_pressure_change`, `check_line_change`,
`explain_verdict`, `draft_moc_package`). Any Rovo agent can add the skill and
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
