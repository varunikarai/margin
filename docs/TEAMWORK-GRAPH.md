# Equipment history from the Teamwork Graph

The Margin panel shows, under the verdict, the history of the equipment the
change is on: past incidents, other changes and work items, and pages such as
the equipment's datasheet. It reads all of it from the
[Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/)
as the user viewing the item, so it never shows anything that person cannot
see.

No language model is involved. An item is in the history for one of two stated
reasons, shown next to it:

- **linked to this item**: the graph has a link between it and this work item;
- **names the equipment**: its summary names the equipment tag as a whole token
  (`P-101` matches `P-101:` but not `P-1010` or `XP-101`).

An item is an incident when its work type is an incident type or its summary
starts with "Incident". Incidents are dated by the date in their summary
(`Incident 2025-08-14: …`) when it has one, otherwise by when they were logged.
Shaping is in `apps/forge/backend/core/graph.ts`, tested in
`apps/forge/test/graph.test.ts`.

## What the app asks the graph

All calls are `api.asUser().requestTeamworkGraph(...)` from the panel's
resolver (`apps/forge/backend/graph.ts`), run in parallel after the verdict has
loaded.

| Answer | Query | Kind |
|---|---|---|
| Work items linked from this item | `MATCH (i:JiraWorkItem {ari: $id})-[:jira_work_item_links_jira_work_item]->(x:JiraWorkItem) RETURN x` | persisted Cypher |
| Work items linking to this item | `MATCH (x:JiraWorkItem)-[:jira_work_item_links_jira_work_item]->(i:JiraWorkItem {ari: $id}) RETURN x` | persisted Cypher |
| Confluence pages linking this item | `MATCH (p:ConfluencePage)-[:content_entity_links_entity]->(i:JiraWorkItem {ari: $id}) RETURN p` | persisted Cypher |
| Remote links on this item | `MATCH (i:JiraWorkItem {ari: $id})-[:jira_work_item_links_jira_work_item_remote_link]->(x:JiraWorkItemRemoteLink) RETURN x` | persisted Cypher |
| Every work item in the project (up to 8 × 25) | `jiraSpaceWorkItems(spaceAri: …)` | curated query |

`$id` is the work item's ARI, `ari:cloud:jira:<cloudId>:issue/<issueId>`; the
project's is `ari:cloud:jira:<cloudId>:project/<projectId>`. Both come from the
Forge context.

Things the gateway enforces (found on the dev site):

- Every operation needs a name of the form `company_operation`
  (`margin_equipmentHistory`, `margin_spaceWorkItems`).
- Raw `cypherQuery` is refused for apps ("restricted and not available to this
  client"); Cypher runs only as a persisted query through `customQuery`.
- A persisted query must give every relationship a label and a direction.

### Persisted queries

A persisted query belongs to the app that registered it, and the app calls it
by its key. The Cypher is in `CYPHER` and the keys, by app id, in `QUERY_KEYS`
(both in `apps/forge/backend/core/graph.ts`). At run time the app looks up
its own id (`getAppContext()`), so one build serves every app id that has
keys; the keys are the same in all environments of an app. Two app ids carry
this code: the one in `manifest.yml`, and the Marketplace listing app
(`apps/forge/listing/`).

A new app id (a copy registered with `forge register`, or the listing app)
registers the four queries for itself with the
[query builder](https://teamwork-graph.atlassian.com/query-builder) or
`POST https://<site>.atlassian.net/gateway/api/twg/cypher-queries`
(signed in as a contributor on the app):

```json
{ "appId": "ari:cloud:ecosystem::app/<your app id>", "name": "margin-linked-out",
  "cypher": "MATCH (i:JiraWorkItem {ari: $id})-[:jira_work_item_links_jira_work_item]->(x:JiraWorkItem) RETURN x",
  "paramsSchema": [{ "name": "id", "type": "ARI", "required": true }] }
```

then adds an entry for its id to `QUERY_KEYS` with the returned `queryKey`
values. Until then the panel says the graph query "is not registered for this
app" and shows the rest (the work items that name the equipment come from a
curated query, which needs no key).

## Scopes

`read:graph:issue:jira`, `read:graph:project:jira`, `read:graph:issue-comment:jira`,
`read:graph:issue-remote-link:jira`, `read:graph:page:confluence`,
`read:graph:space:confluence`. The graph answers a query on an object type
the app has no scope for with an empty result, not an error.

## The data on the demo site

Setup seeds the records the history reads (`apps/forge/backend/records.ts`),
so a fresh site has a history to show:

- three incident work items (`Incident 2025-08-14: P-101 tripped on high
  discharge pressure, …` and two more), created once;
- *Relates* links between each change and the incidents on its equipment, and
  between a revisited change and the one it revisits, added only when missing;
- a **Plant Engineering** space (key `PLANT`, or `MARGIN_CONFLUENCE_SPACE`) with
  a datasheet page per piece of equipment (P-101, E-101, P-102), built from
  `demo-plant/plant.json`, listing and linking its work items, and linked from
  each of them as a remote link (`relationship: datasheet`).

What exists is recorded in the project property `margin.records`, so a
reinstall or upgrade reuses it. A page is rewritten only when the body Margin
would write has changed.

What the graph returned for MOC-13 (P-101, 260 mm impeller) on the dev site on
2026-12-04, about a minute after seeding: linked work items MOC-16, MOC-18 and
the incident MOC-19; the Confluence page *P-101 datasheet · Feed pump P-101*;
its remote link; and the project's 11 work items, of which 5 name P-101.
