# Install Margin on a Jira site

For a Jira site admin. Margin needs nothing on the site beforehand: it creates
its own project, normally with key `MOC`. On a site that already has a `MOC`
project of its own, Margin leaves that project alone and uses the next free
key (`PMOC`, then `MGNMOC`, then `MARGINMOC`). The Margin admin page shows which
key it used (section 2).

You need the **Administer Jira** permission on a Jira Cloud site. Margin runs on
Forge and stores nothing outside Atlassian.

## 1. Install

**From the [installation link](https://developer.atlassian.com/console/install/36fdee43-6895-4bb2-a518-7bd076fcc4b7?signature=AYABeMpuekTvG9wz9Rw3nOpoMIQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQpnastQwU%2FFGNOaTJWsNMQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJEIfFptjUDDSFQEIAIBEIA7UGhgg7MmQaguaF7aSkdHs9tjWTz4%2B5aC2yYI73W%2FZmdpFrea1ChRWTi6QeyC%2FEkFH7zWTPXXsdQDj%2BMAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEmKDvQJmgwPjeERzuxRbkZAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMctNLpjsC4%2FYk9bd6AgEQgDv%2Bo1Pxa5D6rcomRnwIwnfgpSsvVb%2BFw07IVNzUv3Gskx1uaFnkg2lJz96L5ujdZ1zQjwb3bP8Sc9pA2gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATFFEdp4JhZKGyEHSXjb0pQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAytJwI1P7Jv8oen%2F0UCARCAO9K7p1vMRsgrgeLL1ll39NZZkNyR89%2Ba2wHHU0R%2FnSGkCgpuxixONz71vpy6nkfSnpvN7e%2BnrHrXhTI3AgAAAAAMAAAQAAAAAAAAAAAAAAAAAKw1ywtUUaL8zkDK2LxJcVn%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKdjP4nDPGi8rm3QP%2FeKAZm6Gdnpb9M%2B2pwtO4HxQtkW2sZDXWsmcBxYvWTbOUAJP7AqxY39N59WXGnsueXz2bZ8rE%3D&product=jira&product=confluence)**:
open it signed in as a site admin, review the permissions and choose
**Get app**, pick your site, leave **Jira and Confluence both ticked**, and
choose **Install**. Confluence matters: setup writes the equipment datasheets
there, and the MOC package is a Confluence page. Setup runs from the Jira
install only, so if Confluence was added later the datasheets are missing:
press **Re-create sample data** (section 5), which keeps the sample items and
adds the pages. Then give setup a minute or two (see
section 2) and, for the MCP tools, turn them on (section 4).

**From source**, to run your own copy. You need Node 22.23.4+ or 24.22.1+, the
Forge CLI and a Forge login (an Atlassian API token from
id.atlassian.com/manage-profile/security/api-tokens):

```bash
npm install -g @forge/cli
forge login               # email and API token
git clone https://github.com/varunikarai/margin.git && cd margin
npm ci
cd apps/forge
forge register            # asks for a name, a Developer Space and the terms; writes your own app id into manifest.yml
npm run deploy            # build, then forge deploy to development
forge install --site <your-site>.atlassian.net --product jira -e development
forge install --site <your-site>.atlassian.net --product confluence -e development
```

No site yet? Create a free development site with Rovo on it
(`forge site provision`; for Codegeist, the steps are on
[the resources page](https://codegeist2026.devpost.com/resources)). A regular
Atlassian Cloud trial may not include Rovo, and without it the agent and the
skill cannot run.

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
   uses the business task-tracking template instead. Margin marks the project
   it made (project property `margin.setup`). A `MOC` project without that
   mark belongs to someone else: setup writes nothing to it, attaches no check
   to its workflows, and goes on to `PMOC`, then `MGNMOC`, then `MARGINMOC`,
   using the first that is free or already Margin's. A key Jira refuses (a
   project the app cannot see, or one in the trash) is passed over the same
   way. The plant explorer, the daily clock and the agent tools all follow the
   key setup used.
2. **Demo changes.** It creates eight work items in that project, covering all
   four outcomes (three BLOCK: one on C2, one an overdue temporary change on
   C4, and *L-101: isolation valves added at both ends* on C6, the closed-in
   water reaching 36.82 barg against the line's 10.00 barg; three NEEDS_MOC,
   two of which fail once the other is approved; one PASS; one NEEDS_DATA), each
   with its proposed change in the `margin.change` property. Their keys are
   recorded on the project (property `margin.demo`).
3. **Plant records.** Around the demo changes it creates three incident work
   items, links each change to the incidents on its equipment, and writes a
   datasheet page per piece of equipment in a Confluence space **Plant
   Engineering** (key `PLANT`), linked from each of its work items. A `PLANT`
   space with another name is someone else's: Margin writes nothing there and
   uses `MGNPLANT` (then `MARGINPLANT`) instead. What it
   made is recorded on the project (property `margin.records`). The panel's
   *Equipment history* reads these back from the Teamwork Graph.
4. **MOC workflow.** It creates a global workflow, **Margin MOC workflow**,
   a management-of-change lifecycle modelled on OSHA 29 CFR 1910.119(l), with
   a status for the pre-startup safety review of 1910.119(i), *Implemented
   (PSSR)* (a status only: Margin runs no PSSR checks):

   ```
   Draft → Technical review → Hazard review → Approved → Implemented (PSSR) → Closed
   ```

   with *Return to draft* from either review and from Approved, *Reject* from
   either review (to **Rejected**) and *Reopen*. A status that already exists
   on your site with one of these names is reused as it is, never changed.
5. **Margin's checks on it.**
   - *Approve* (Hazard review → Approved) carries the *Margin design-limit
     check*: BLOCK and NEEDS_DATA are refused with the arithmetic.
   - *Close* (Implemented → Closed) carries the *Margin close check*: a
     temporary change past its approved end (check C4), or with no
     end on record, is refused. The person records a decision instead:
     *Close: temporary change removed* once it is out and the plant restored,
     or *Extend: new review*, which sends it back to Technical review, where
     the approval check runs again on the new end date. Jira's history shows
     who took which, and when.
   - The same *Close* check also refuses a change whose approval no longer
     covers it: the plant data changed since (a register import) or the change
     itself was edited, and the change checks as BLOCK or NEEDS_DATA today.
     The message names what changed and today's verdict; the change goes back
     through Approve with *Extend: new review*.
6. **The project on it.** If the `MOC` project still has the workflow its
   template created (Backlog, Selected for Development, In Progress, Done; or
   To Do, In Progress, Done), setup moves its change work type (Task) onto
   the MOC workflow through a new scheme, **Margin MOC workflow scheme**.
   Items in a to-do status go to Draft, In Progress to Technical review, and
   Done to Approved (the old check sat on Done, so Done meant
   approved). Every other work type, incidents included, keeps its workflow.
   A project whose workflow you have shaped yourself is left as it is, with
   the design-limit check on every transition into a Done status, and no
   other project is touched.
7. **The board, by hand.** Jira has no API for board columns, so the board
   shows the seven MOC statuses as hidden until you map them: board menu
   (*…*) → *Configure columns*, drag Draft to Backlog, the two reviews to
   Selected for Development, Approved and Implemented (PSSR) to In Progress,
   Closed and Rejected to Done, then *Publish*. Until then the change items
   are on the workflow but not on the board.

Open any of the new work items: the **Margin** panel in the right-hand column
shows the verdict (*What do these numbers mean?* under the gauge explains barg,
pump shutoff pressure and design pressure in a line each), and under it the
equipment history (it can take a minute
after the install for the graph to have the new links). Move *P-101: replace
impeller 240 mm → 260 mm* through Technical review and Hazard review, then
*Approve*: Jira refuses it and shows the arithmetic. *P-102* with the same
impeller goes through. The temporary bypass on *E-101* was approved until 2026-12-01;
now that it is past that date C4 gives BLOCK, so *Approve* refuses it, and on
an item already implemented *Close* refuses it until someone records a
decision.

To try a check yourself, create a work item in the `MOC` project and use
**Propose a change** in its Margin panel. For the trapped-liquid check (C6):
choose *L-101 · Cooling water supply to E-101*, set *Can be closed in at both
ends while full of liquid* to *Yes*, and *Save and check*. C6 gives BLOCK:
the closed-in water heated to its highest temperature would reach 36.82 barg,
above the line's 10.00 barg design pressure. Editing one of the eight demo items
instead replaces its demo change until setup runs again (an update you
accept, see section 3) and puts it back.

To put the MOC workflow on a project you shaped yourself: *Settings → Work
items → Workflow schemes*, add **Margin MOC workflow** to the project's
scheme for the work type you file changes as, and publish. Margin's checks
are already on it.

Setup writes what it did to the app log (`forge logs` for a copy installed from
source, lines starting `setup:`).

Setup does not run inside the install itself. The lifecycle trigger, which
Forge stops after 25 s, only puts a setup job on a Forge queue; a queue
consumer with up to 300 s does the work, one job at a time, so a re-sent
install event waits and then reuses what the first run made. **Give it a
minute or two after the install, then refresh the `MOC` project**: the
project, the eight demo items, the incidents, the PLANT datasheets and the MOC
workflow appear as setup reaches them. The log shows `setup: queued`, then
`setup: consumer started` and `setup: finished in … s`. A step that fails is
retried a minute later, up to three times. If the project still lacks the
demo items or the Margin MOC workflow after that, `forge logs` shows which
step failed (`setup: finished … failed: …` or `giving up`); uninstall and
install again, and setup reuses the project and whatever demo items and
records the earlier runs made.

**Which key it used, and how the run went:** Jira settings (cog) → **Apps** →
**Margin equipment register** → *Sample data*. It names the project, lists the
sample items with their keys, and shows the last setup run: when, how long,
the key, any key it passed over and why ("MOC belongs to another project
("Mobile Ops"), so Margin left it alone"), and any step that failed.

How long it takes, measured: on the development site, an uninstall and
install (Jira and Confluence) with app 8.9.0 on 2026-12-06 queued the job in
0.6 s and finished setup in 20.6 s, reusing the project, demo items, records
and workflow already there. On a second test site, also with
the project already there, app 4.1.0 took 28.5 s into Jira alone (2026-12-21) and
16.5 s into Jira and Confluence from the installation link (2026-12-22). A first
install on a site with none of them creates everything and has not been timed
yet.

### The plant explorer

**Apps** (top bar) → **Margin plant explorer** is one page listing every work
item in the `MOC` project (or the project named in `MARGIN_PROJECT_KEY`): key
and summary, equipment, change type with the end date of a temporary change,
the verdict computed now, the value against the limit it is read by, whether
the approval on record still covers the change, and the Jira status. The title
says how many open changes cannot be approved today, and under it each status
has its count and what it means. Open changes come first, the worst verdict on
top; closed ones follow, and items with no change have their own table. Choose
a change to see its pressure path drawn: beside the table on a wide screen,
under the row on a narrow one. The filters show the open items, the ones Margin
refuses approval now, and the open temporary changes past their end. Each key
links to its work item. The page computes every verdict as it loads and
records none. It reads as the person viewing it, so it lists only the items
they can browse, and shows the newest 200. It needs no new permission, so the
update that adds it is a minor version.

### The daily C4 clock

Once a day, a scheduled trigger runs check C4 on the open temporary changes
in the `MOC` project (the newest 200 open items), as the app, and stores which ones are past their
approved end (and which have no end date) in a Jira app property,
`margin.clock`, that only the app can write. The plant explorer shows the last
run and marks the flagged items; the Margin panel on a flagged item says so,
and whether C4 computed now still agrees (an end date extended since clears
the flag at the next run). The run is not a verdict: it is not added to the
verdict history and never counts as an approval. Forge starts the first run
some time after the deploy, so the explorer says "no run yet" until then. The
app is installed in Jira and in Confluence and each installation runs its own
trigger, so the clock may run twice a day; the second run only refreshes the
same property. `forge logs` shows each run on a line starting `c4-clock`. The
trigger needs no new permission, so the update that adds it is a minor version.

### If setup could not create the project

It creates nothing and logs the reason when:

- every key it may use (`MOC`, `PMOC`, `MGNMOC`, `MARGINMOC`) is taken by
  another project or refused by Jira: set `MARGIN_PROJECT_KEY` (below);
- Jira refuses both templates: create a company-managed project yourself
  (*Projects → Create project → Kanban → company-managed*), then set
  `MARGIN_PROJECT_KEY` to its key and reinstall.

To use a different key in a copy installed from source:
`forge variables set -e development MARGIN_PROJECT_KEY <KEY>`, deploy, reinstall.
A project named this way is used as it is, even one Margin did not create:
setup adds the sample items to it and Margin's check to its workflows.
The project must be company-managed: Margin adds its check through Jira's
workflow API for company-managed projects.

Setup needs no extra permission for the workflow: creating statuses,
workflows and schemes and switching a project's scheme all come under the
*Manage Jira configuration* scope Margin already has for its check.

## 3. Accept the update that adds the verdict history

Margin needs the `storage:app` permission for its own storage: the equipment
register state and the verdict runs recorded before the history moved to Jira
app properties (still readable). Adding a permission makes a major version, and Jira keeps running
the old version on a site until an admin accepts it. A fresh install already
has it. On a site that installed Margin before the history was added:

- **Installation link:** admin.atlassian.com → **Apps** → **Sites** → *your
  site* → **Connected apps** → **View app details** on Margin, then review and
  accept the update offered there.
- **From source:** `forge install --upgrade --site <your-site>.atlassian.net --product jira -e development`.

The update that adds the equipment history (Teamwork Graph and Confluence
permissions) is accepted the same way; a copy from source also needs
`forge install --site <your-site>.atlassian.net --product confluence -e development`.

Accepting the update runs setup again. It reuses the project and the eight demo
items, and puts their demo inputs back.

## 4. Let MCP clients use Margin (optional)

Margin exposes five tools, `check_change` (pumps), `check_pressure_change`
(operating limits, alarms, trips, design and relief set pressure),
`check_line_change` (lines closed in), `explain_verdict` and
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

Check both again after accepting an update that adds permissions, and after
an uninstall and install: on the dev site, the update that added the equipment
history left both switches off (found 2026-12-04; tools worked again once both
were turned back on), and so did the reinstall of 2026-12-06.

### Connect an MCP client

The address is `https://mcp.atlassian.com/forge/<app id>`, where the app id is
the uuid in `manifest.yml` (`app.id`). For the app behind the installation
link that is:

```
https://mcp.atlassian.com/forge/36fdee43-6895-4bb2-a518-7bd076fcc4b7
```

The client signs in with OAuth in the browser, as you, and you pick the site.
In Claude Code, add it from the folder you will run Claude Code in, such as
your clone of this repository, then start Claude Code there:

```bash
cd margin
claude mcp add --transport http margin https://mcp.atlassian.com/forge/36fdee43-6895-4bb2-a518-7bd076fcc4b7
claude
```

`claude mcp add` saves the server for the folder it runs in (its default
`local` scope): Claude Code started from another folder does not see it. Add
`--scope user` to have it in every folder. In Claude Code, `/mcp` lists
*margin*; choose it and **Authenticate** to sign in and pick your site. Then
ask, for example: *Use Margin's check_change on P-101 with a 260 mm impeller
and show the arithmetic.* Margin returns BLOCK: 10.80 barg at shutoff against
E-101's 10.00 barg. If a tool call is refused as "not allowed to expose its
tools", the switch above is off on one of the installations.

Every tool takes the key of a work item in the `MOC` project only (or the
project named in `MARGIN_PROJECT_KEY`). Any other key, such as `HR-5`, a
slip such as `MOX-1`, a lower-case `moc-3` or a bare issue id, is refused
before anything is read, recorded or written: "MOX-1 is not a MOC work item.
Margin's tools take MOC keys only, for example MOC-3."

A change recorded on a work item is held to the same rules as the panel's
save, however it was written (over REST, for example): a permanent change
that sets no design value (only `newSpec.notes`), or a line's highest liquid
temperature below the one it is closed in at, checks as NEEDS_DATA, so
*Approve* refuses it and the check tools by key return NEEDS_DATA.

The check tools answer ERROR, never a verdict, when a work item key comes
with new values or an equipment tag: with a key they check the change
recorded on that item, so the values would go unchecked. Called with an
equipment tag, they also answer ERROR when a
value would otherwise go unchecked: a field the equipment does not have (a set
pressure on a pump), an input whose name is a near miss of a field
(`densityKgM3` or `density_max_kg_m3` for `densityMaxKgM3`), a permanent change given only as a
description, an end date (`expiry`) with no `changeType` (it would be checked
as permanent and C4 skipped), or a line's highest liquid temperature below the one it is
closed in at on record (C6 would read no warming; the panel save refuses it
too). A value ten times or more off the record gives NEEDS_DATA, whatever the
checks said of it, and `unitCheck` lists those values, so the client can ask
whether the unit is right. If it is, correct the plant register first. The three check tools run the same function and
read any field a client sends; each declares the inputs for its kind of change
(`check_change` four pump fields, with density read but not declared, `check_pressure_change` the operating limit,
alarm, trip, design and set pressure, `check_line_change` the closed-in
values).

A copy deployed from source uses its own app id. A copy running in a Forge
development environment shows each tool with `_development` added to its
name. To have an agent use the tools the way Margin's Rovo skill does, give it
[`skills/review-plant-change/SKILL.md`](skills/review-plant-change/SKILL.md).

## 5. Remove or re-create the sample data

Jira settings → **Apps** → **Margin equipment register** → *Sample data*
(Jira administrators only).

- **Remove sample data** asks first, then deletes the sample work items (the
  eight changes and three incidents). It deletes an item only when setup
  recorded it and the item still carries setup's `margin.sample` mark for
  that slot, is still in Margin's project and has no sub-tasks; anything else
  is kept and listed with the reason. It does
  not delete the project, the Margin MOC workflow or scheme, any status, the
  datasheet pages in Confluence or the verdict history. After a removal,
  an app upgrade does not bring the sample back.
- **Re-create sample data** queues one setup run (the same one an install
  runs). About a minute later any removed sample items are back, with new keys;
  items still there are kept. Datasheet pages are created if they are missing,
  otherwise reused and updated.

## 6. Uninstall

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
  the `margin.demo`, `margin.records` and `margin.setup` records, the **Margin MOC workflow**
  and its scheme, and Margin's checks on the workflows. Uninstalling
  deletes nothing on your site. If you are not reinstalling, move the project back
  to its old scheme (*Project settings → Workflows → Switch scheme*), delete
  the Margin MOC workflow and scheme, remove the check from any other
  workflow (the transition into Done → *Rules*), and delete the project if
  you no longer want it.

Reinstalling finds the same project, the same eight demo items, the same
workflow and scheme and the checks already on them: no second project, no
duplicate items, no second workflow, no second check.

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
made against the old data. The bundled plant is never written over an
import: while an import is running, or after one that stopped part way,
every check refuses until an import completes, however long that takes. If
the register cannot be read, the approval check refuses the transition rather
than falling back to the bundled plant. Unset the variable to go back.

### Import your own equipment register

Jira settings → Apps → **Margin equipment register** (Jira administrators
only: on every call the app also asks Jira whether you hold **Administer
Jira**, and refuses if not). On an install that reads the bundled demo plant
(the default), **Check** works and **Import** is off until
`MARGIN_PLANT_SOURCE=sql` is set as above. Paste the register as CSV, one row
per value:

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
in metres, a pressure in bare `bar` or `psi` that does not say gauge or
absolute (write `barg` or `bara`, `psig` or `psia`), a value no field can
take such as a negative flow or a pressure below absolute zero, a highest
liquid temperature below the one the line is closed in at, a misspelt
field a check reads such as `alarmhigh` or `design_pressure`, a number with no source, a relief
valve that is not in the register, a value given twice, two tags that
differ only in letter case, a pump listed downstream of itself, a field on the
wrong kind of item such as an impeller on a vessel (the check that reads it runs
only on a pump, so it would never be checked), a file saved with
semicolons or tabs between columns, a decimal comma such as `9,5`) or what the import
would add, change and remove, with any value that would move ten times or
more (a specific gravity entered as kg/m3, psi entered as barg, MPa entered
as barg on a suction or closed-in pressure) listed as a
warning to check before importing. A compressibility, bulk modulus, expansion
coefficient or density with nothing on record to compare with (a first
import, a new item) is listed the same way when it is outside the usual range
for a liquid on the side that makes a check pass, such as a compressibility
copied per psi (only 1/Pa is accepted) or 2.2 GPa written as 2.2 MPa. Every number needs a source (VENDOR, DATASHEET, ESTIMATE or USER): a
blank one is refused rather than read as a firm datasheet value, because only
ESTIMATE triggers C2's caution near a limit. **Import** is offered only
for a register with no problems, and replaces the whole register (up to
10,000 rows; a longer file is refused). Changes approved before an import keep
their approval, and the panel shows "Plant data changed since approval" and the
plant explorer "Approved on older plant data" beside the verdict computed on the
new data, so a change the import made unsafe shows as refused.
While an import runs, and if one stops half way, every check refuses until an
import completes; if an import fails or times out, the page says so and shows
the register as not finished. Whoever owns the plant's design data (usually process safety
or document control) imports again after each change to the register; the page
shows when it was last imported and by which account, and lists the last five
imports under *Import history*, each with its outcome and how many tags it
added, changed and removed. Every import that touches the register, including one that fails part
way, is kept as a Jira app property that only the app can write
(`margin.import.<time>.<id>`): the account, the time, the plant hash before and
after, and which tags were added, changed or removed.
