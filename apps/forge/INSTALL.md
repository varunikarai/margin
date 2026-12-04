# Install Margin on a Jira site

For a Jira site admin. Margin needs nothing on the site beforehand: if the site
has no project with key `MOC`, the app creates one.

You need the **Administer Jira** permission on a Jira Cloud site. Margin runs on
Forge and stores nothing outside Atlassian.

## 1. Install

**From the installation link** (the link given with the Codegeist submission):
open it signed in as a site admin, pick your site, review the permissions and
choose **Get it now**.

**From source**, if you have the Forge CLI (Node 22.23.4+ or 24.22.1+) and want
to run your own copy:

```bash
git clone https://github.com/varunikarai/margin.git && cd margin
npm ci
cd apps/forge
forge register            # gives your copy its own app id in manifest.yml
npm run deploy            # build, then forge deploy to development
forge install --site <your-site>.atlassian.net --product jira -e development
forge install --site <your-site>.atlassian.net --product confluence -e development
```

Install it in **Confluence** on the same site too: that is where setup writes
the equipment datasheets. Without Confluence, everything else works and the
history shows no datasheets. A copy with its own app id also needs its own
Teamwork Graph query keys (see `docs/TEAMWORK-GRAPH.md`).

## 2. What the install does

Margin's setup runs once, right after the install, as the app:

1. **Project.** It looks for a project with key `MOC`. If there is none, it
   creates **Plant Changes** (key `MOC`): company-managed, Kanban, led by the
   admin who installed the app. If another project already has that name it
   is called *Plant Changes (MOC)*. If Jira refuses the software template it
   uses the business task-tracking template instead.
2. **Demo changes.** It creates six work items in that project, one per outcome
   (BLOCK, NEEDS_MOC, PASS, NEEDS_DATA and an overdue temporary change), each
   with its proposed change in the `margin.change` property. Their keys are
   recorded on the project (property `margin.demo`).
3. **Plant records.** Around the demo changes it creates three incident work
   items, links each change to the incidents on its equipment, and writes a
   datasheet page per piece of equipment in a Confluence space **Plant
   Engineering** (key `PLANT`), linked from each of its work items. What it
   made is recorded on the project (property `margin.records`). The panel's
   *Equipment history* reads these back from the Teamwork Graph.
4. **Approval check.** It adds the *Margin design-limit check* validator to
   every transition into a Done status in the project's workflow.

Open any of the new work items: the **Margin** panel in the right-hand column
shows the verdict, and under it the equipment history (it can take a minute
after the install for the graph to have the new links). Try moving *P-101: replace impeller 240 mm → 260 mm* to Done:
Jira refuses it and shows the arithmetic. *P-102* with the same impeller goes
through.

Setup writes what it did to the app log (`forge logs` for a copy installed from
source, lines starting `setup:`).

### If setup could not create the project

It creates nothing and logs the reason when:

- the key `MOC` is held by a project in the trash: restore it, or delete it
  permanently, then reinstall;
- Jira refuses both templates: create a company-managed project with key `MOC`
  yourself (*Projects → Create project → Kanban → company-managed*), then
  reinstall.

To use a different key in a copy installed from source:
`forge variables set -e development MARGIN_PROJECT_KEY <KEY>`, deploy, reinstall.
The project must be company-managed: Margin adds its check through Jira's
workflow API for company-managed projects.

## 3. Accept the update that adds the verdict history

Margin keeps every verdict in its own storage, which needs the `storage:app`
permission. Adding a permission makes a major version, and Jira keeps running
the old version on a site until an admin accepts it. A fresh install already
has it. On a site that installed Margin before the history was added:

- **Installation link:** admin.atlassian.com → **Apps** → **Sites** → *your
  site* → **Connected apps** → **View app details** on Margin, then review and
  accept the update offered there.
- **From source:** `forge install --upgrade --site <your-site>.atlassian.net --product jira -e development`.

The update that adds the equipment history (Teamwork Graph and Confluence
permissions) is accepted the same way; a copy from source also needs
`forge install --site <your-site>.atlassian.net --product confluence -e development`.

Accepting the update runs setup again. It reuses the project and the six demo
items, and puts their demo inputs back.

## 4. Let MCP clients use Margin (optional)

Margin exposes three tools, `check_change`, `explain_verdict` and
`draft_moc_package`, to MCP clients
such as Claude Code. Atlassian keeps an app's MCP tools off on every site
until an admin turns them on:

admin.atlassian.com → **Apps** → **Sites** → *your site* → **Connected apps** →
**View app details** on Margin → **Details** tab → **Tools** section →
*Expose tools to MCP-compatible apps* → **Enable tools**.

Margin is installed in Jira and in Confluence, and **each installation has its
own Tools switch**: Connected apps lists Margin as a group with two rows. Turn
the tools on in both. With only the Jira one on, an MCP client still gets
"not allowed to expose its tools over the external MCP endpoint on this site".

Check both again after accepting an update that adds permissions: on the dev
site, the update that added the equipment history left both switches off
(found 2026-12-04; tools worked again once both were turned back on).

## 5. Uninstall

admin.atlassian.com → **Apps** → **Sites** → *your site* → **Connected apps**
→ **View app details** on Margin → **Uninstall** (top right). From source:
`forge uninstall`. (Jira's own *Manage apps* page now only points to
admin.atlassian.com.)

What goes and what stays:

- **Do not count on:** the verdict history. It is kept in the app's
  properties in Jira, and Atlassian does not document whether those outlast an
  uninstall. Runs from before that store, kept in Forge storage, go: Forge keeps
  an uninstalled app's storage only for a limited period.
- **Stays:** the project, its work items (incidents included) and their links,
  the Plant Engineering space and its datasheets, each item's `margin.change`,
  the `margin.demo` and `margin.records` records, and the *Margin design-limit check*
  on the workflow's Done transitions. Margin never deletes anything on your
  site. If you are not reinstalling, remove the check from the workflow
  (*Project settings → Workflows*, edit the workflow, the transition into
  Done → *Rules*) and delete the project if you no longer want it.

Reinstalling finds the same project, the same six demo items and the check
already on the workflow: no second project, no duplicate items, no second
check.

## Optional: plant data in Forge SQL

By default the checks read the demo plant bundled with the app. To read the
equipment register from Forge SQL instead:

```bash
forge variables set -e development MARGIN_PLANT_SOURCE sql
npm run deploy
```

The register's table is created on the next install, upgrade or check, and
seeded from the bundled plant when it is empty, so verdicts do not change and
recorded verdicts keep the same plant hash. If that first fill is cut off part
way, checks refuse rather than read the rows written so far, and the fill
starts again by itself 15 minutes later. After that, the register is the
source: an import changes the next verdict, and the panel flags approvals
made against the old data. If the register cannot be read, the approval check
refuses the transition rather than falling back to the bundled plant. Unset
the variable to go back.

### Import your own equipment register

Jira settings → Apps → **Margin equipment register** (Jira administrators
only). Paste the register as CSV, one row per value:

```
tag,kind,name,field,value,unit,source,ref
P-101,pump,Feed pump P-101,shutoffHead,95,m,VENDOR,"vendor curve, 240 mm impeller"
P-101,pump,,downstream,E-101,,,
E-101,exchanger,Exchanger E-101,designPressure,10,barg,DATASHEET,nameplate
E-101,exchanger,,reliefBasis.psvTag,PSV-101,,,
E-101,exchanger,,reliefBasis.scenarios,fire; tube rupture,,,
```

[`demo-plant/register.csv`](../../demo-plant/register.csv) is the whole demo
plant in this format; start from it. **Check** reads it and lists every problem
by line (an unknown unit, a unit of the wrong kind such as a design pressure
in metres, a relief valve that is not in the register, a value given twice)
or what the import would add, change and remove. **Import** is offered only
for a register with no problems, and replaces the whole register.
While an import runs, and if one stops half way, every check refuses until an
import completes. Whoever owns the plant's design data (usually process safety
or document control) imports again after each change to the register; the page
shows when it was last imported and by which account.
