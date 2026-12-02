# Forge app

The Atlassian Forge app. Before a plant change is approved in Jira, it runs the
engine (`packages/engine`) on the change and Jira refuses the approval when a
design limit is exceeded, showing the arithmetic.

## What is in it

| Module | Key | What it does |
|---|---|---|
| `jira:workflowValidator` | `margin-change-validator` | Runs the engine before the approval transition. `BLOCK` and `NEEDS_DATA` are refused with the arithmetic; `PASS` and `NEEDS_MOC` may proceed. Fails closed if the check cannot run. |
| `jira:issuePanel` | `margin-verdict-panel` | Shows the verdict, the value against the limit and the arithmetic for the change on the work item. |
| `action` | `check_change` | The same check for Rovo and MCP clients: by work item key, or by equipment tag plus the new values. |
| `action` | `explain_verdict` | Plain-language explanation of a work item's result from a fixed template (no language model), next to the same verdict fields. |
| `rovo:skill` | `review-plant-change` | Procedure for an agent: call `check_change`, relay the verdict and arithmetic exactly. |
| `rovo:mcp` | `margin-mcp` | Exposes `check_change` and `explain_verdict` to external MCP clients. |
| `trigger` (install, upgrade) | `margin-setup` | Seeds the two demo changes in project `MOC` and attaches the validator to every transition into a Done status. |

No language model computes a verdict. No web triggers (they make the app
ineligible for Runs on Atlassian).

## Where the change comes from

Each work item stores its proposed change in the issue property `margin.change`:

```json
{
  "assetTag": "P-101",
  "type": "permanent",
  "newSpec": { "impellerDiameter": { "value": 260, "unit": "mm" } }
}
```

Plant data comes from `demo-plant/plant.json`, bundled at build time, until the
Forge SQL equipment register replaces it.

## Layout

- `backend/` TypeScript for every function. `backend/core/` is pure (no Forge APIs) and fully unit tested.
- `src/index.js` is **generated** by `npm run build` (esbuild bundles `backend/` with the engine). The manifest's handlers point at it. It is git-ignored.
- `src/frontend/panel.tsx` is the UI Kit panel, bundled by Forge.
- `skills/review-plant-change/SKILL.md` is the Rovo skill.

The esbuild step exists because the engine imports its files with `.ts`
extensions, which Forge's own TypeScript loader cannot emit.

## Develop

```bash
npm install                 # from the repo root (workspaces)
npm test --workspace @margin/forge
npm run typecheck --workspace @margin/forge
npm run lint --workspace @margin/forge      # build, then forge lint
```

Forge CLI 16 needs Node 24.22.1+ (or 22.23.4+).

## Deploy and install

```bash
cd apps/forge
npm run deploy              # build, then forge deploy to development
forge install --site <your-site>.atlassian.net --product jira -e development
```

On install the app looks for a company-managed project with key `MOC` (set the
`MARGIN_PROJECT_KEY` variable to use another), creates the two demo work items
and attaches the validator to its workflow. Check `forge logs` for the
`setup:` lines.

In a development environment, `forge variables set -e development MARGIN_SELFTEST on`
makes the install also try both approvals as the app and log Jira's answers.

### MCP

The MCP server is off by default, per app and per site. A site admin enables it:
admin.atlassian.com → Apps → Sites → *site* → Connected apps → Margin → Tools →
"Expose tools to MCP-compatible apps" → Enable tools. Enable tools before
connecting the app to Confluence.
