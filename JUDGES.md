# Trying Margin: a short path

Short on time? [Watch the demo](https://youtu.be/MAuM4zRQ4sk) (3:27).

About 15 minutes in Jira, plus 1 minute to re-run every number below on your
own machine.

**Only have a minute?** [Try it in your browser](https://varunikarai.github.io/margin/): the same engine, four
steps, nothing to install. Step 3 is the two changes that only fail together.
Then [run our whole test](https://varunikarai.github.io/margin/#test): one click decides all 42 cases on your own
device and lists the two Margin gets wrong.

## The five criteria, and where to check each

| Criterion | What to look at | Check it |
|---|---|---|
| **Technological Implementation** | Jira itself refuses *Approve*. Setup creates the workflow with Margin's check already on it, so there is nothing to wire up. One deterministic engine sits behind the gate, the panel, the Rovo agent and the five MCP tools; no language model decides a verdict | [Section 3](#3-where-to-look-about-10-minutes), *The refusal*. Then type your own impeller size in the panel: it isn't a fixed path. Code: [`packages/engine`](packages/engine). Tests: 424 engine, 1,098 Forge app and 401 Python, re-run in [section 5](#5-re-run-every-number-about-1-minute-after-npm-ci) |
| **Design** | One verdict, one reason and one next step, then the pressure path, the gauge and every step of the arithmetic below it. The same verdict wording in the panel, the refusal, the explorer and the Confluence page | [Section 3](#3-where-to-look-about-10-minutes), *The maths* and *The plant explorer*. Pictures: [README, "What it looks like"](README.md#what-it-looks-like) |
| **Potential Impact** | For the engineers who approve plant changes in Jira. Management of change is one of the five areas where OSHA issued the most citations at U.S. refineries ([OSHA 3918](https://www.osha.gov/Publications/OSHA3918.pdf), p.3), and four of the six checks look for failures on its list. Four changes from published accident reports, run through the checks with the page or paragraph for every input, one miss included. On 42 cases fixed before Margin was run on them, 17 of them unsafe, a checklist let 14 through and Margin let 1 through; Margin also refused 1 of 17 safe changes. We built 35 of the cases and rebuilt 7 from public reports, so this is not a real-world rate. The pump estimate was also checked against makers' catalogue figures for 120 real pumps: 723 of 746 impeller increases within 10% | Run them live: [the 42 cases](https://varunikarai.github.io/margin/#test), [the four published changes](https://varunikarai.github.io/margin/#accidents). Written up: [docs/REAL-CASE-REPLAY.md](docs/REAL-CASE-REPLAY.md), [benchmark/RESULTS.md](benchmark/RESULTS.md) |
| **Innovation** | Two changes that are each allowed alone and only fail together: Margin checks a change with the ones already approved on the same pressure path, refuses it, and names the other one | [Section 3](#3-where-to-look-about-10-minutes), *Two changes that only fail together*: 9.84 and 9.82 barg alone, 10.24 barg together, limit 10.00 |
| **Presentation** | The [demo video](https://youtu.be/MAuM4zRQ4sk) (3:27), and the same story in the README with every number traceable | [README](README.md), [how to check every number](README.md#check-every-number) |

**Good to know.** The demo plant is invented. Margin doesn't replace the person
who approves the change.

## 1. Install (about 3 minutes, then 1 to 2 minutes of setup)

Use the [installation link](https://developer.atlassian.com/console/install/36fdee43-6895-4bb2-a518-7bd076fcc4b7?signature=AYABeMpuekTvG9wz9Rw3nOpoMIQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQpnastQwU%2FFGNOaTJWsNMQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJEIfFptjUDDSFQEIAIBEIA7UGhgg7MmQaguaF7aSkdHs9tjWTz4%2B5aC2yYI73W%2FZmdpFrea1ChRWTi6QeyC%2FEkFH7zWTPXXsdQDj%2BMAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEmKDvQJmgwPjeERzuxRbkZAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMctNLpjsC4%2FYk9bd6AgEQgDv%2Bo1Pxa5D6rcomRnwIwnfgpSsvVb%2BFw07IVNzUv3Gskx1uaFnkg2lJz96L5ujdZ1zQjwb3bP8Sc9pA2gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATFFEdp4JhZKGyEHSXjb0pQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAytJwI1P7Jv8oen%2F0UCARCAO9K7p1vMRsgrgeLL1ll39NZZkNyR89%2Ba2wHHU0R%2FnSGkCgpuxixONz71vpy6nkfSnpvN7e%2BnrHrXhTI3AgAAAAAMAAAQAAAAAAAAAAAAAAAAAKw1ywtUUaL8zkDK2LxJcVn%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKdjP4nDPGi8rm3QP%2FeKAZm6Gdnpb9M%2B2pwtO4HxQtkW2sZDXWsmcBxYvWTbOUAJP7AqxY39N59WXGnsueXz2bZ8rE%3D&product=jira&product=confluence)
(steps in [apps/forge/INSTALL.md](apps/forge/INSTALL.md#1-install)).
Choose **Get app**, pick your site, and leave **Jira and Confluence both
ticked** so they install together. You need the Administer Jira permission.

No **Plant Engineering** space in Confluence after two minutes? Setup ran before
Confluence was ready. Open Jira settings → **Marketplace apps** → **Margin
equipment register** → *Sample data* → **Re-create sample data**. It keeps the
work items and adds the datasheets.

Setup then creates, as the app:

- a company-managed project **Plant Changes**, key `MOC`. If your site already
  has a `MOC` project, Margin leaves it alone and uses `PMOC` (then `MGNMOC`,
  `MARGINMOC`). Nothing in any existing project is changed.
- the **Margin MOC workflow** on that project, with Margin's check on
  *Approve* and *Close*
- eight sample changes, three past incidents and the links between them
- datasheet pages for P-101, E-101 and P-102 in a Confluence space **Plant
  Engineering** (key `PLANT`, or `MGNPLANT` if your site has another `PLANT`)

To see which key it used: Jira settings → **Apps** → **Margin equipment
register** → *Sample data*. Refresh the project after a minute or two.

## 2. The sample changes and their verdicts

Work item keys depend on your site, so the items are named by summary.
*Approve* refuses BLOCK and NEEDS_DATA, and lets PASS and NEEDS_MOC through.

| Work item | Verdict | The numbers |
|---|---|---|
| P-101: replace impeller 240 mm → 260 mm | **BLOCK**, Approve refused | C2: 10.80 barg at shutoff ≥ E-101 design pressure 10.00 barg (estimate). C5: relief basis does not cover blocked outlet from P-101 |
| P-102: replace impeller 240 mm → 260 mm | NEEDS_MOC, Approve allowed | C2: 10.80 barg < E-102 design pressure 16.00 barg |
| P-101: replacement impeller from a new supplier (240 mm, same spec) | PASS, Approve allowed | C2: 9.42 barg < 10.00 barg; supplier change is administrative |
| P-101: 260 mm impeller, vendor curve attached (shutoff head 100 m) | NEEDS_MOC, Approve allowed | C2: 9.84 barg < 10.00 barg, from the vendor curve; within 10%, so the review confirms the head |
| E-101: temporary hose bypass (approved until 2026-12-01) | **BLOCK**, Approve refused | C4: past its approved end (10 days overdue on 2026-12-11) |
| P-101: replace impeller 240 mm → 245 mm | **NEEDS_DATA**, Approve refused | C2: 9.76 barg, below 10.00 barg but within 10% on an estimate, so a vendor curve is needed |
| L-101: isolation valves added at both ends | **BLOCK**, Approve refused | C6: closed-in water reaches 36.82 barg ≥ line design pressure 10.00 barg |
| P-101: raise suction pressure 1.5 → 1.9 barg | NEEDS_MOC, Approve allowed, unless the vendor-curve impeller above is already approved | C2: 9.82 barg < 10.00 barg alone; 10.24 barg ≥ 10.00 barg together |

## 3. Where to look (about 10 minutes)

The Margin panel is in the right-hand column of every work item, under
**Apps** → **Margin** (*Design-limit check*): click it to open it.

- **The refusal.** Open *P-101: replace impeller 240 mm → 260 mm*, move it
  to *Technical review*, then *Hazard review*, then choose *Approve*. Jira
  refuses it with the numbers. *P-102* with the same impeller goes through.
- **Two changes that only fail together.** Approve *P-101: 260 mm impeller,
  vendor curve attached*: it goes through at 9.84 barg. Then try *P-101: raise
  suction pressure 1.5 → 1.9 barg*, which passes on its own at 9.82 barg. Jira
  refuses it and names the approved change: with both, 10.24 barg against
  E-101's 10.00. In the other order, the impeller is the one refused.
- **The maths.** In the Margin panel on any item: *Show the maths*. Every
  step, the estimate flagged, the formula version.
- **The history.** Same panel, *Verdict history*: every run with its inputs
  and hashes; *Replay* re-runs a past verdict and says whether it reproduces.
- **The MOC package.** Same panel, *Write MOC package*: a Confluence page with
  the change, the verdict, the arithmetic, the limits, the equipment history
  and a sign-off table.
- **The plant explorer.** Top bar → **Apps** → **Margin plant explorer**:
  every change in the project, its verdict now against its limit, its approval
  state, overdue temporary changes. Choose one to see its pressure path.
- **The MCP tools.** Five tools (`check_change`, `check_pressure_change`,
  `check_line_change`, `explain_verdict`, `draft_moc_package`). An admin turns
  them on first: [INSTALL.md section 4](apps/forge/INSTALL.md#4-let-mcp-clients-use-margin-optional).
- **The Rovo agent.** In Rovo chat, choose *Margin MOC reviewer* and ask it
  about a work item by its key. It has six actions: check a change, a
  pressure setpoint or a closed-in line, explain a verdict, write the MOC
  package, and post the verdict as a comment when you ask.
  [docs/ROVO-AGENT.md](docs/ROVO-AGENT.md).
- **The Rovo skill.** In Rovo chat, ask it to check a plant change by its
  work item key. What it calls and when:
  [SKILL.md](apps/forge/skills/review-plant-change/SKILL.md).
- **The equipment register.** Jira settings → **Apps** → **Margin equipment
  register**: *Check* reads a register CSV and says what it would change.
  *Import* is off on a default install, which reads the bundled demo plant;
  [INSTALL.md](apps/forge/INSTALL.md#import-your-own-equipment-register) says
  how to turn it on.

## 4. Remove the sample (under a minute)

Jira settings → **Apps** → **Margin equipment register** → *Sample data* →
**Remove sample data**, then confirm. It deletes only the work items setup
made and marked as its sample; anything you created or moved is kept and
listed. The project, workflow and datasheet pages stay. **Re-create sample
data** brings the items back, with new keys, about a minute later.

## 5. Re-run every number (about 1 minute after `npm ci`)

Node 22 or newer, Python 3.12 or newer.

```bash
git clone https://github.com/varunikarai/margin.git && cd margin
npm ci
```
About 15 s.

```bash
npm run demo:verdicts --workspace @margin/forge -- 2026-12-11
```
Under 1 s. Runs the engine on the seed data. Expected, among the lines:

```
change-1  P-101: replace impeller 240 mm → 260 mm
  BLOCK, Approve refused: P-101: C2 10.80 barg ≥ E-101 design pressure 10.00 barg.
change-4  P-101: 260 mm impeller, vendor curve attached (shutoff head 100 m)
  NEEDS_MOC, Approve allowed: P-101: not a replacement in kind; MOC review required. C2 9.84 barg < E-101 design pressure 10.00 barg.
change-6  P-101: replace impeller 240 mm → 245 mm
  NEEDS_DATA, Approve refused: P-101: cannot be confirmed with the data on record. C2 9.76 barg < E-101 design pressure 10.00 barg.
change-7  L-101: isolation valves added at both ends
  BLOCK, Approve refused: L-101: C6 36.82 barg ≥ L-101 design pressure 10.00 barg.
change-8  P-101: raise suction pressure 1.5 → 1.9 barg
  NEEDS_MOC, Approve allowed: P-101: not a replacement in kind; MOC review required. C2 9.82 barg < E-101 design pressure 10.00 barg.
  with change-4 approved: BLOCK, Approve refused: P-101 together with change-4, already approved: C2 10.24 barg ≥ E-101 design pressure 10.00 barg.
```
Leave the date off to evaluate C4 against today.

```bash
npm test
```
About 5 s. Expected, among the lines: `Tests  424 passed (424)` (engine)
and `Tests  1098 passed (1098)` (Forge app, which pins all eight verdicts in
`apps/forge/test/demo.test.ts`).

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r verification/requirements.txt
pytest -q verification
```
About 20 s. Expected: `401 passed`. A second version of each check,
in Python, compared with the engine on shared vectors.
