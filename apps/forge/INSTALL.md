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
```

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
3. **Approval check.** It adds the *Margin design-limit check* validator to
   every transition into a Done status in the project's workflow.

Open any of the new work items: the **Margin** panel in the right-hand column
shows the verdict. Try moving *P-101: replace impeller 240 mm → 260 mm* to Done:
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

Accepting the update runs setup again. It reuses the project and the six demo
items, and puts their demo inputs back.

## 4. Let MCP clients use Margin (optional)

Margin exposes two tools, `check_change` and `explain_verdict`, to MCP clients
such as Claude Code. Atlassian keeps an app's MCP tools off on every site
until an admin turns them on:

admin.atlassian.com → **Apps** → **Sites** → *your site* → **Connected apps** →
**View app details** on Margin → **Details** tab → **Tools** section →
*Expose tools to MCP-compatible apps* → **Enable tools**.

Turn the tools on before you connect the app to Confluence. Doing it the other
way round can leave the tools refused with "not allowed to expose its tools".

## 5. Uninstall

admin.atlassian.com → **Apps** → **Sites** → *your site* → **Connected apps**
→ **View app details** on Margin → **Uninstall** (top right). From source:
`forge uninstall`. (Jira's own *Manage apps* page now only points to
admin.atlassian.com.)

What goes and what stays:

- **Goes:** the verdict history. Forge keeps an uninstalled app's storage
  only for a limited period, and a reinstall is a new installation with a new,
  empty history.
- **Stays:** the project, its work items, each item's `margin.change`, the
  `margin.demo` record of the demo items, and the *Margin design-limit check*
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
recorded verdicts keep the same plant hash. After that, the register is the
source: an edit there changes the next verdict, and the panel flags approvals
made against the old data. If the register cannot be read, the approval check
refuses the transition rather than falling back to the bundled plant. Unset
the variable to go back.
