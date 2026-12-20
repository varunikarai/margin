# Margin privacy policy

Effective: 22 December 2026

This policy covers the Margin app for Jira ("Margin"), published by
Varunika Rai and Aeshvarya Awasthi ("we"). It says what data Margin reads, what it writes, where
that data lives and how to reach us.

## Summary

- Margin runs entirely on Atlassian Forge. It has no servers of its own and
  calls no external services: no analytics, no tracking. Data leaves Atlassian
  only as the answer to an MCP client a person has connected and asked. Its
  production build is eligible for Atlassian's
  [Runs on Atlassian](https://go.atlassian.com/runs-on-atlassian) program.
- No language model computes a verdict. Every verdict comes from a
  deterministic engine that runs inside the app. An AI model sees Margin's
  answers only when a person asks for them through one: the Rovo agent or
  skill, which Atlassian runs, or an outside MCP client, which an admin must
  first allow. The answer then goes to that service under its own terms.
- Your site's data stays in your Atlassian site and in the app's Forge
  storage, which only the app can read. We do not receive a copy.

## What Margin reads

On the Jira site where it is installed, through Atlassian's APIs:

- work items in the project Margin manages (by default key `MOC`), the
  proposed change recorded on each one (issue property `margin.change`) and
  the project's Margin properties (`margin.demo`, `margin.records`);
- the project's workflow, to put it on the Margin MOC workflow or add
  Margin's approval check;
- the equipment history of a work item from the Atlassian Teamwork Graph
  (linked work items, remote links, Confluence pages that link to it). These
  reads run as the person viewing the work item, so Margin shows only what
  that person can already see;
- for the Rovo and MCP tools, the work item key or the change values the
  caller gives it.

## What Margin writes to your site

- On install or upgrade: the project (if none exists), eight demo work
  items, three demo incident work items, links between them, the proposed
  change on each demo item, and the Margin MOC workflow with Margin's checks
  on *Approve* and *Close*. If the project still has the workflow its
  template created, a workflow scheme puts its change work type on the MOC
  workflow; otherwise Margin's approval check goes on the project's
  transitions into Done.
- When Margin is also installed in Confluence: a space (default key `PLANT`)
  with one datasheet page per piece of demo equipment.
- When someone saves a change in the Margin panel: that change, in the work
  item's `margin.change` property.
- On the project setup created, `margin.setup`, and on each sample work item,
  `margin.sample`: markers that say what Margin made, so it never takes over
  or deletes anything else.
- After each check on a work item, and once a day for the open ones: the latest
  verdict, in the work item's `margin` property, so that it can be searched
  with JQL.
- When someone asks for the MOC package: a Confluence page for that change,
  and a link to it on the work item.
- When someone asks the Rovo agent to post the verdict: a comment on the work
  item, as that person.

Margin deletes work items only when a Jira administrator chooses **Remove
sample data** and confirms, and then only the sample items its setup made and
marked; an item someone added sub-tasks to is kept. It deletes nothing else on your site.

## What Margin stores in its own storage

Every time the engine runs on a work item, Margin stores a verdict record in
the app's own properties on your Jira site, which only the app can write
(older records stay in the app's Forge storage). A record
holds:

- when the check ran, which part of the app ran it, and, when Jira provides
  one, the Atlassian account ID of the person whose action ran it;
- the change as checked and the equipment data used (stored once per
  distinct data set), each with its SHA-256 hash;
- the engine and formula versions, the verdict and the arithmetic.

Margin also keeps, in the app's properties:

- for each change that reaches *Approve*, `margin.inforce.<work item>`: the
  change as checked, whether it is pending, approved or closed, when, and the
  id of its approval's verdict record, so that a later approval on the same
  equipment is checked together with it;
- for each MOC package, `margin.package.<work item>`: which Confluence page
  holds it.

And, in the same places: the equipment register an administrator
imports, with a record of each import (the account ID, the time, and which tags
changed), and the result of the daily check on temporary changes.

The account ID is the only personal data Margin collects. It stores no names,
email addresses or other profile data, beyond anything a person types into a
change's description.

## App logs

Margin writes short operational lines to Forge's app log: what setup did
(work item and page keys, and the account ID of the admin it made lead of a
new project or who removed the sample data), each check's work item key or
equipment tag with its verdict (the approval check adds its one-line reason),
the page or comment it wrote, how long the panel took to load, and the error
message when a step fails. Atlassian decides when
these logs are visible to us, under its log-access rules for Forge apps.

## Where the data lives

The app's properties in Jira and its Forge storage are hosted by Atlassian in
the Atlassian cloud and follow the data residency of your Atlassian site. Atlassian's own privacy policy and
security practices apply to it: <https://www.atlassian.com/legal/privacy-policy>
and <https://www.atlassian.com/trust>.

## How long it is kept

Verdict records are kept while Margin is installed, as an audit trail of each
approval. When Margin is uninstalled, Atlassian deletes the app's Forge
storage for that site after Forge's retention period; Atlassian does not say
whether the app's properties in Jira go with it. Data Margin wrote to Jira or
Confluence (work items, properties, pages, the workflow check) stays on your
site until you remove it.

## Sharing

We do not sell, share or transfer any data. We receive none to share.

## Changes

We will post any change to this policy here, with a new effective date.

## Contact

Questions about privacy: open an issue at
https://github.com/varunikarai/margin/issues (it is public, so leave out
anything from your site). Report a security problem privately, with
[Report a vulnerability](https://github.com/varunikarai/margin/security/advisories/new).
