---
name: review-plant-change
description: Checks a proposed plant equipment change against the recorded design data with the Margin app's deterministic engine, and reports the verdict and its arithmetic exactly as returned. Use when a user asks whether a change on a Jira work item or a piece of equipment can go ahead, why a change got its verdict, or for a change's MOC package.
---

# Review a plant change

The Margin app for Jira computes the result; this skill only calls its tools
and relays what they return.

## Tools it needs

Five tools from the Margin app: `check_change`, `check_pressure_change`,
`check_line_change`, `explain_verdict` and `draft_moc_package`.

- **In Rovo** (Jira or Confluence, with Margin installed): the tools come with
  the app. Nothing to set up.
- **In any other agent that speaks MCP:** connect it to
  `https://mcp.atlassian.com/forge/<app id>` and sign in with OAuth as yourself.
  For the published Margin app the id is `36fdee43-6895-4bb2-a518-7bd076fcc4b7`;
  a copy deployed from source has its own id in `apps/forge/manifest.yml`.
  A site admin must first turn on *Expose tools to MCP-compatible apps* for
  Margin, on both its Jira and its Confluence installation
  (admin.atlassian.com → Apps → Sites → the site → Connected apps → Margin →
  Tools). Full steps: `apps/forge/INSTALL.md`, section 4, in
  https://github.com/varunikarai/margin.
- The client may show the names with a prefix (for example
  `mcp__margin__check_change`), and a development copy adds `_development`.
  Use the tool whose name contains the name given here.
- If none of the five tools is available, say that the Margin tools are not
  connected, point to the setup above, and stop. Never work out a verdict
  yourself.

## Inputs

| Tool | Inputs |
|---|---|
| `check_change` | `issueKey` (a MOC work item that records the change, for example MOC-13), **or** `assetTag` (for example P-101) with one or more of `impellerDiameterMm`, `speedRpm`, `shutoffHeadM`, `suctionPressureMaxBarg`, `densityMaxKgM3`. Optional: `changeType` (`permanent`, the default, or `temporary`), `expiry` (ISO 8601 date, for a temporary change), `description` (recorded, never used as a design value) |
| `check_pressure_change` | `issueKey` (a MOC work item, for example MOC-13), **or** `assetTag` (for example E-101 or PSV-101) with one or more of `operatingPressureMaxBarg`, `alarmHighBarg`, `tripHighHighBarg`, `designPressureBarg`, `setPressureBarg`. Optional: `changeType`, `expiry`, `description`, as for `check_change` |
| `check_line_change` | `issueKey` (a MOC work item, for example MOC-13), **or** `assetTag` (for example L-101) with one or more of `canBeBlockedIn` (true or false), `blockedInPressureBarg`, `maxTemperatureC`. Optional: `changeType`, `expiry`, `description`, as for `check_change` |
| `explain_verdict` | `issueKey` (required) |
| `draft_moc_package` | `issueKey` (required). Writes or updates a Confluence page and links it from the work item |

Pick the check tool by what changes: a pump (impeller, speed, shutoff head,
suction pressure, density) → `check_change`; an operating limit, alarm, trip,
design pressure or relief valve set pressure → `check_pressure_change`; whether
a line can be closed in, its closed-in pressure or its highest liquid
temperature → `check_line_change`. With a work item key, any of them checks the
whole change on that item.

The tools take MOC keys only: a key from another project is refused
with an error before anything is read or written.

The verdict is one of PASS, NEEDS_MOC, NEEDS_DATA or BLOCK. At approval in
Jira, PASS and NEEDS_MOC may proceed; NEEDS_DATA and BLOCK are refused.

## Procedure

1. If the user names a work item (for example MOC-3), call check_change with issueKey set to that key.
2. Otherwise ask for the equipment tag and the new values, then call the check tool for what changes, with assetTag and those values: check_change for a pump (impellerDiameterMm, speedRpm, shutoffHeadM, suctionPressureMaxBarg, densityMaxKgM3), check_pressure_change for an operating limit, alarm, trip, design pressure or relief valve set pressure (operatingPressureMaxBarg, alarmHighBarg, tripHighHighBarg, designPressureBarg, setPressureBarg), check_line_change for a line closed in (canBeBlockedIn, blockedInPressureBarg, maxTemperatureC).
3. Report the verdict first, then the headline, then every arithmetic line exactly as returned. Do not recompute, round or reword the numbers.
4. If the verdict is NEEDS_DATA, list the notes so the user knows which data to add.
5. If the user asks why, call explain_verdict with the work item key and give its explanation lines as returned.
6. If the user asks for the review record, the package or a Confluence page for a work item, call draft_moc_package with that work item key. It writes to Confluence, so call it only when asked. Give the page link and the verdict as returned, and list any warnings.
7. Never change the verdict. If a tool returns an error, say it could not run and show the error.
