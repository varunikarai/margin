/**
 * Runs when the app is installed or upgraded on a site (lifecycle trigger).
 *
 * 1. Seeds the two demo changes as work items in the MOC project, each with
 *    its proposed change in the `margin.change` property.
 * 2. Attaches the Margin validator to every transition into a DONE status in
 *    that project's workflows, through Jira's workflow API.
 * 3. In a development install with MARGIN_SELFTEST=on, tries the approval on
 *    both demo items as the app and logs what Jira answered: the gate check.
 *
 * Every step logs and carries on; a failure here never breaks the install.
 * The project key defaults to MOC (set MARGIN_PROJECT_KEY to change it).
 */

import { getAppContext, route } from "@forge/api";
import { DEMO_CHANGES } from "./core/demo.ts";
import { type ForgeRule, type StatusRead, type WfRead, findOurRule, withValidator } from "./core/workflow.ts";
import { JiraError, jiraJson, writeChangeProperty } from "./jira.ts";

export const VALIDATOR_MODULE_KEY = "margin-change-validator";

interface Project {
  id: string;
  key: string;
  issueTypes: { id: string; name: string; subtask: boolean }[];
}

function projectKey(): string {
  return (process.env["MARGIN_PROJECT_KEY"] ?? "MOC").trim();
}

function appId(): string | undefined {
  try {
    // ari:cloud:ecosystem::app/<uuid>
    const ari = getAppContext().appAri.toString();
    return ari.split("/").pop();
  } catch {
    return undefined;
  }
}

function adf(text: string) {
  return { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

async function issueExists(key: string): Promise<boolean> {
  try {
    await jiraJson(route`/rest/api/3/issue/${key}?fields=summary`);
    return true;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return false;
    throw e;
  }
}

export const DEMO_PROPERTY = "margin.demo";

async function readDemoKeys(projectKey: string): Promise<Record<string, string>> {
  try {
    const r = await jiraJson<{ value?: Record<string, string> }>(route`/rest/api/3/project/${projectKey}/properties/${DEMO_PROPERTY}`);
    return r.body.value ?? {};
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return {};
    throw e;
  }
}

/** Create (or find) the demo work items. Returns slot → issue key. */
export async function seedDemoChanges(project: Project): Promise<Record<string, string>> {
  // The keys live in a project property, not app storage: app storage is
  // wiped on uninstall, a project property is not, so a reinstall reuses the
  // same demo items instead of creating new ones.
  const known = await readDemoKeys(project.key);
  const type = project.issueTypes.find((t) => !t.subtask && /task/i.test(t.name)) ?? project.issueTypes.find((t) => !t.subtask);
  if (!type) throw new Error(`project ${project.key} has no standard work type`);

  const out: Record<string, string> = {};
  for (const demo of DEMO_CHANGES) {
    let key = known[demo.slot];
    if (!key || !(await issueExists(key))) {
      const created = await jiraJson<{ key: string }>(route`/rest/api/3/issue`, {
        method: "POST",
        body: {
          fields: {
            project: { id: project.id },
            issuetype: { id: type.id },
            summary: demo.summary,
            description: adf(demo.description),
          },
        },
      });
      key = created.body.key;
      console.log(`setup: created ${key} for ${demo.slot}`);
    }
    // Always (re)write the change, so an upgrade restores the demo inputs.
    await writeChangeProperty(key, demo.change, "app");
    out[demo.slot] = key;
  }
  await jiraJson(route`/rest/api/3/project/${project.key}/properties/${DEMO_PROPERTY}`, { method: "PUT", body: out });
  return out;
}

/** Attach the validator to the project's workflows. */
export async function wireValidator(project: Project): Promise<string[]> {
  const schemes = await jiraJson<{ values: { workflowScheme: { defaultWorkflow?: string; issueTypeMappings?: Record<string, string> } }[] }>(
    route`/rest/api/3/workflowscheme/project?projectId=${project.id}`,
  );
  const names = new Set<string>();
  for (const v of schemes.body.values) {
    if (v.workflowScheme.defaultWorkflow) names.add(v.workflowScheme.defaultWorkflow);
    for (const n of Object.values(v.workflowScheme.issueTypeMappings ?? {})) names.add(n);
  }
  if (names.size === 0) throw new Error(`no workflow found for project ${project.key}`);

  const read = await jiraJson<{ workflows: WfRead[]; statuses: StatusRead[] }>(route`/rest/api/3/workflows`, {
    method: "POST",
    body: { workflowNames: [...names] },
  });

  const report: string[] = [];
  for (const wf of read.body.workflows) {
    if (wf.isEditable === false) {
      report.push(`${wf.name}: not editable (system workflow); copy it into an editable workflow first`);
      continue;
    }
    const caps = await jiraJson<{ forgeRules?: ForgeRule[] }>(route`/rest/api/3/workflows/capabilities?workflowId=${wf.id}`);
    const rule = findOurRule(caps.body.forgeRules ?? [], VALIDATOR_MODULE_KEY, appId());
    if (!rule) {
      report.push(`${wf.name}: Margin validator not offered by Jira for this workflow`);
      continue;
    }
    const update = withValidator(wf, read.body.statuses, rule);
    if (!update) {
      report.push(`${wf.name}: validator already attached`);
      continue;
    }
    const { added, ...body } = update;
    await jiraJson(route`/rest/api/3/workflows/update`, { method: "POST", body });
    report.push(`${wf.name}: validator attached to ${added.join(", ")}`);
  }
  return report;
}

/**
 * Development gate check: try to approve both demo items as the app and log
 * Jira's answer. Change #2 is moved back afterwards so the demo can be re-run.
 */
export async function selfTest(keys: Record<string, string>): Promise<void> {
  for (const slot of ["change-1", "change-2"]) {
    const key = keys[slot];
    if (!key) continue;
    const t = await jiraJson<{ transitions: { id: string; name: string; to: { statusCategory: { key: string } } }[] }>(
      route`/rest/api/3/issue/${key}/transitions`,
    );
    const done = t.body.transitions.find((x) => x.to.statusCategory.key === "done");
    const back = t.body.transitions.find((x) => x.to.statusCategory.key === "new");
    if (!done) {
      console.log(`selftest ${slot} ${key}: no transition to done available`);
      continue;
    }
    try {
      const r = await jiraJson(route`/rest/api/3/issue/${key}/transitions`, { method: "POST", body: { transition: { id: done.id } } });
      console.log(`selftest ${slot} ${key} → "${done.name}": HTTP ${r.status} (allowed)`);
      if (back) {
        await jiraJson(route`/rest/api/3/issue/${key}/transitions`, { method: "POST", body: { transition: { id: back.id } } });
        console.log(`selftest ${slot} ${key}: moved back to "${back.name}"`);
      }
    } catch (e) {
      console.log(`selftest ${slot} ${key} → "${done.name}": ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export async function run(event: unknown): Promise<void> {
  const key = projectKey();
  console.log(`setup: ${JSON.stringify((event as { eventType?: string })?.eventType ?? "lifecycle")} for project ${key}`);
  let project: Project;
  try {
    project = (await jiraJson<Project>(route`/rest/api/3/project/${key}`)).body;
  } catch (e) {
    console.error(`setup: project ${key} not found or not readable: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  let keys: Record<string, string> = {};
  try {
    keys = await seedDemoChanges(project);
    console.log(`setup: demo changes ${JSON.stringify(keys)}`);
  } catch (e) {
    console.error(`setup: seeding failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    for (const line of await wireValidator(project)) console.log(`setup: ${line}`);
  } catch (e) {
    console.error(`setup: wiring the validator failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (process.env["MARGIN_SELFTEST"] === "on") {
    try {
      await selfTest(keys);
    } catch (e) {
      console.error(`selftest failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
