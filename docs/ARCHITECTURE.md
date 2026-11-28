# Architecture

```mermaid
flowchart LR
  WI[Jira work item<br/>plant change] --> R[Forge resolver]
  DS[(Forge SQL<br/>equipment, limits,<br/>relief basis, audit)] --> R
  R --> E{{Engine<br/>pure function}}
  E --> V[Verdict + arithmetic]
  V --> P[Issue panel<br/>gauge + the maths]
  V --> WV[Workflow validator<br/>blocks Approve / Start-up]
  V --> A[Rovo agent<br/>explains, drafts MOC package]
  V --> M[rovo:mcp tools<br/>Claude Code, Claude Desktop]
  TWG[Teamwork Graph<br/>history, datasheets] --> P
  V --> AU[(Audit record)]
```

## Principles
- **The engine decides, nothing else does.** `evaluate(change, plant)` is a
  pure TypeScript function: no I/O, no language model. The agent and the MCP
  tools only explain and draft.
- **Every number is traceable.** Each result carries its inputs with units and
  sources, the formula, the formula version and every arithmetic step.
- **Two implementations, one truth.** Shared JSON vectors in `test-vectors/`
  bind the TypeScript engine and the independent Python verifiers.

## Layout
| Path | What |
|---|---|
| `packages/engine` | Contracts, typed units, checks, `evaluate()` |
| `apps/forge` | Forge app: manifest, resolvers, UI, Rovo, MCP, workflow |
| `verification` | Independent Python verifiers |
| `test-vectors` | Shared vectors |
| `demo-plant` | Seed data for the demo site |
| `docs` | Engineering basis, architecture, install and test guides |
