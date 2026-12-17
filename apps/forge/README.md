# Forge app

The Atlassian Forge app. Before a plant change is approved in Jira, it runs the
engine (`packages/engine`) on the change and Jira refuses the approval when a
design limit is exceeded, showing the arithmetic.

## What is in it

| Module | Key | What it does |
|---|---|---|
| `jira:workflowValidator` | `margin-change-validator` | Runs the engine before the approval transition (*Approve* on the MOC workflow; every transition into Done on any other workflow). `BLOCK` and `NEEDS_DATA` are refused with the arithmetic; `PASS` and `NEEDS_MOC` may proceed. Fails closed if the check cannot run, and refuses an approval it cannot record in the history. |
| `jira:workflowValidator` | `margin-close-validator` | On *Close* in the MOC workflow: refuses a temporary change past its approved end (C4) or with no end on record, and names the two decisions (*Close: temporary change removed*, *Extend: new review*). After C4, refuses a change whose approval no longer covers it (plant data changed or change edited since) when it would now be refused, and sends it back through Approve. Recorded in the history as a close check. Fails closed. |
| `jira:issueContext` | `margin-verdict-context` | On every work item in project `MOC` (or any item with a change recorded), with no setup: the verdict as a lozenge on the collapsed glance, and when opened the verdict, what to do next, the change form, "show the maths" (each check's arithmetic, and on demand its formula and version, every input with unit, source and reference, the results and citations) and the verdict history. |
| `jira:issuePanel` | `margin-verdict-panel` | The same view in the wide main column, arithmetic open. Added per item from the Apps menu, or for all items by a Jira admin (panel menu → *Show for all work items*). |
| `action` | `check_change` | The same check for Rovo and MCP clients: by MOC work item key, or by equipment tag plus the new values (pump inputs). Every action refuses a key from any other project before reading anything. |
| `action` | `check_pressure_change` | The same check, same function, with the inputs for an operating limit, alarm, trip, design pressure or relief set pressure. |
| `action` | `check_line_change` | The same check, same function, with the inputs for a line that can be closed in (C6): closed-in yes or no, closed-in pressure, highest liquid temperature. |
| `action` | `explain_verdict` | Plain-language explanation of a MOC work item's result from a fixed template (no language model), next to the same verdict fields. |
| `action` | `draft_moc_package` | Writes or updates the MOC package page for a MOC work item in Confluence and links it from the item; returns the page link and the verdict. |
| `action` | `post_verdict_comment` | Checks the change on a MOC work item and posts the verdict, the arithmetic and the missing data as a comment, as the person who asked. For the Rovo agent; not an MCP tool. |
| `rovo:agent` | `margin-moc-reviewer` | *Margin MOC reviewer*: calls the six actions and relays what they return ([ROVO-AGENT.md](../../docs/ROVO-AGENT.md)). |
| `jira:entityProperty` | `margin-verdict-search` | Indexes the latest verdict on each work item (issue property `margin`) for JQL. |
| `rovo:skill` | `review-plant-change` | Procedure for an agent: call the check tool that fits the change, relay the verdict and arithmetic exactly; write the package with `draft_moc_package` when asked. |
| `rovo:mcp` | `margin-mcp` | Exposes five of the actions (`check_change`, `check_pressure_change`, `check_line_change`, `explain_verdict`, `draft_moc_package`) to external MCP clients. |
| `jira:adminPage` | `margin-register` | The equipment register: check a pasted CSV register line by line, import it into the Forge SQL register, or copy out the register in use ([INSTALL.md](INSTALL.md#import-your-own-equipment-register)). |
| `jira:globalPage` | `margin-explorer` | The plant explorer (Apps → Margin plant explorer): the newest 200 work items in `MOC` with equipment, change type, the verdict computed now against the limit it is read by, the approval state and the Jira status, filtered to open, refused or overdue temporary changes, under a count by status, with the chosen change's pressure path drawn. Custom UI (`ui/`). Reads as the viewing user, records nothing. |
| `scheduledTrigger` (daily) | `margin-c4-clock` | Runs C4 on the open temporary changes in `MOC` as the app and stores the overdue ones (and those with no end date) in the Jira app property `margin.clock`; the explorer and the panel show the flag. Not a verdict record, never an approval. |
| `sql` | `margin-plant` | The Forge SQL equipment register (`equipment` table) used when `MARGIN_PLANT_SOURCE=sql`; each import is also copied to the Jira app property `margin.register.current` so the Confluence installation (MCP) checks against it. |
| `trigger` (install, upgrade) + `consumer` | `margin-setup`, `margin-setup-consumer` | Puts one setup job on the `margin-setup` queue (the trigger has 25 s, too little for a fresh site); the consumer (300 s, one job at a time, a failed step retried a minute later) finds project `MOC` or creates it, seeds the eight demo changes and the plant records around them (incidents, links, datasheet pages in Confluence), creates the Margin MOC workflow with both checks on it, and moves the project's change work type onto it when the project still has its template workflow (`backend/mocSetup.ts`). On any other workflow of the project it attaches the design-limit check to every transition into a Done status. |

The panel also shows the equipment's history (incidents, other changes, the
datasheet) read from the Teamwork Graph API as the viewing user. See
[docs/TEAMWORK-GRAPH.md](../../docs/TEAMWORK-GRAPH.md).

Every run of the engine on a work item (validator, panel save, re-check, a new
version of the change seen by the panel, `check_change` or `explain_verdict` by
key, writing the MOC package) is stored in the verdict history, whether it ran
in Jira, in Rovo or over MCP. See [Verdict history](#verdict-history).

No language model computes a verdict. No web triggers (they make the app
ineligible for Runs on Atlassian).

## MOC package

**Write MOC package** in the panel, or the `draft_moc_package` tool, writes the
review record for the change to the plant space in Confluence
(`MARGIN_CONFLUENCE_SPACE`, default `PLANT`), under a page called *MOC
packages*, as **MOC package · <key>**. It runs the check (recorded with
surface `moc-package`, so the page cites its own verdict record) and holds:

1. the change: equipment, type, end date of a temporary change, and each value on record next to the proposed one;
2. the verdict, whether approval may proceed, and the record's change hash, plant-data hash and engine version;
3. the limits, with the same headroom as the panel's gauge;
4. each check with its arithmetic, formula version and estimate flag;
5. the equipment history from the Teamwork Graph (incidents, other changes, datasheets);
6. the verdict history with its hashes;
7. an empty sign-off table, one row per MOC role.

Everything on the page is engine output or a record read back; no language
model writes any of it. Text from Jira is escaped, and only http(s) links are
written as links.

Writing it again updates the same page (a new Confluence version, found by
its title) and refreshes the work item's link, which has the fixed globalId
`margin-moc-package-<key>` and relationship *MOC package*. The page is written
as the person who pressed the button, so Confluence names them and applies its
own permissions. If Confluence refuses them (for example no write access in
the plant space, which setup creates as the app), the app writes the page and
the panel and tool say so. The change is always read as the person first, so
someone who cannot see the work item cannot write its package.

## Where the change comes from

Each work item stores its proposed change in the issue property `margin.change`:

```json
{
  "assetTag": "P-101",
  "type": "permanent",
  "newSpec": { "impellerDiameter": { "value": 260, "unit": "mm" } }
}
```

Every new value goes in `newSpec`. A change written over REST with values under
any other name is refused: they would never be checked.

Plant data comes from `demo-plant/plant.json` (50 items), bundled at build time.
With `MARGIN_PLANT_SOURCE=sql` it is read from a Forge SQL equipment register
instead, seeded from the same file when empty ([INSTALL.md](INSTALL.md)).

## Verdict history

Each record keeps what an auditor needs to re-do the check without trusting
anything else:

- when (the instant the engine ran, which is also the clock the C4 check used),
  who (Atlassian account, when Jira gives one) and which surface ran it, and the
  transition for a workflow check;
- the change JSON exactly as checked, with its SHA-256;
- the SHA-256 of the plant data used. Each distinct plant data set is stored
  once under its hash, so the record points at the exact data;
- the engine version and each check's formula version;
- the verdict, allowed or refused, each check's status and arithmetic, and the
  values compared against each limit.

**Replay** (a button on every history entry) loads the stored change and plant
data, runs today's engine at the recorded instant and compares the result check
by check and step by step. It also says what the same change gives today, with
current plant data and today's date, and whether that differs.

**Edited after approval.** The approval is the latest workflow check that
allowed the transition. If the change on the item no longer has the hash that
was approved (edited in the panel, or written straight to `margin.change` over
REST), the panel shows *Edited after approval* with what the change checks as
now, the collapsed glance says *Edited after approval*, and the new version is
recorded the first time the panel sees it.

**Approved on older plant data.** If the change is the one approved but the
plant data is not (a register import since), the panel shows *Plant data
changed since approval* and the plant explorer *Approved on older plant data*,
each beside the verdict computed on today's data. The approval stays on record,
and a change the new data makes unsafe shows as refused there. *Close* will not
let it through: when the plant data or the change has changed since approval
and the change checks as refused today, Close refuses with what changed and
today's verdict, and the change goes back through Approve (*Extend: new
review*). A plant change that leaves the change allowed does not stop the
close. C4 decides first, as before.

**Where it is stored.** The app's properties in Jira
(`/rest/forge/1/app/properties`, see `backend/appStore.ts` and
`backend/store.ts`): one property per run, `margin.run.<key>.<time>.<id>`, each
plant data set once under `margin.plant.<sha256>`, and the package link under
`margin.package.<key>`. Why:

- both of the app's installations reach it. Margin is installed in Jira and in
  Confluence, and MCP tool calls run in the Confluence installation. Forge
  storage (KVS, custom entities, Forge SQL) is separate for each installation,
  so runs kept there over MCP never reached the panel. Every installation calls
  Jira's REST API, so a Jira app property is one history for all of them;
- only the app can write it. An issue property can be rewritten by anyone with
  edit rights on the item over REST, which is the wrong property for an audit
  trail of approvals;
- an item's history is one key listing, sorted by time; a value over Jira's
  32 KB limit is gzipped and split into parts, with a hash, so a cut-off write
  reads as missing, never as other data;
- it survives deploys and upgrades. Atlassian does not document whether app
  properties outlast an uninstall, so do not count on the history after one.
  Runs recorded before this store, in the Forge storage of the installation
  that ran them (entity `verdict`), are still read and shown, never written;
- no record, no approval: if the record of an allowing check cannot be stored,
  the validator refuses the transition.

## Layout

- `backend/` TypeScript for every function. `backend/core/` is pure (no Forge APIs) and fully unit tested.
- `src/index.js` is **generated** by `npm run build` (esbuild bundles `backend/` with the engine). The manifest's handlers point at it. It is git-ignored.
- `ui/` is the Custom UI (React, built with Vite to `static/ui` by `npm run build`). `ui/src/main.tsx` is the one entry for the issue panel, the context panel, the register page and the plant explorer; `ui/src/screens/` has a file for each.
- `src/frontend/` is pure logic the Custom UI imports (next steps, limit bars, history groups, the wording of statuses and errors), with no Forge imports, so it is unit tested. The MOC package uses the limit bars too.
- `backend/store.ts` is the only code that touches the history store.
- `skills/review-plant-change/SKILL.md` is the Rovo skill.

The esbuild step exists because the engine imports its files with `.ts`
extensions, which Forge's own TypeScript loader cannot emit.

## Develop

```bash
npm install                 # from the repo root (workspaces)
npm test --workspace @margin/forge
npm run typecheck --workspace @margin/forge
npm run lint --workspace @margin/forge      # build, offline manifest and UI checks, then forge lint (needs a Forge login)
```

Forge CLI 16 needs Node 24.22.1+ (or 22.23.4+).

## Deploy and install

Needs the Forge CLI and a Forge login. A copy of your own needs its own app id
first (`forge register`, see [INSTALL.md](INSTALL.md#1-install)).

```bash
cd apps/forge
npm run deploy              # build, then forge deploy to development
forge install --site <your-site>.atlassian.net --product jira -e development
```

Adding the history added the `storage:app` scope (and the `verdict` entity).
A scope change is a major version: an installed app keeps running the old
version until a site admin accepts the update (in development,
`forge install --upgrade --site <your-site>.atlassian.net --product jira -e development`).
A new deploy that changes the entity indexes cannot be installed until Forge
has finished indexing (`forge storage entities indexes list -e development`).

The installation link comes from the production environment:
`npm run build && forge deploy --non-interactive -e production`, then share it
from the developer console (*Distribution*). The Marketplace listing is a
second app id with the same code: see [listing/README.md](listing/README.md).

On install the app looks for a project with key `MOC` (set the
`MARGIN_PROJECT_KEY` variable to use another). If there is none it creates a
company-managed one named *Plant Changes*, led by the admin in the install or
upgrade event. A `MOC` project Margin did not make is left alone, and the next
free key of `PMOC`, `MGNMOC` and `MARGINMOC` is used. It then creates the eight
demo work items and the plant records around them, and puts the project on the
Margin MOC workflow with both checks. Check `forge logs` for the `setup:`
lines. For a site admin installing cold, see [INSTALL.md](INSTALL.md).

In a development environment, `forge variables set -e development MARGIN_SELFTEST on`
makes the install also try both approvals as the app and log Jira's answers.

### MCP

The MCP server is off by default, per app and per site. A site admin enables it:
admin.atlassian.com → Apps → Sites → *site* → Connected apps → View app details
on Margin → Details → Tools → "Expose tools to MCP-compatible apps" → Enable tools. Margin has two
installations on a site (Jira and Confluence), each with its own switch: enable both, and check them again
after an update that adds permissions (see INSTALL.md §4).
