/**
 * Runs when the app is installed or upgraded on a site (lifecycle trigger).
 *
 * 0. Finds the MOC project, or creates it (company-managed, led by the admin
 *    who installed or upgraded the app) on a site that has none.
 * 1. Seeds the two demo changes as work items in the MOC project, each with
 *    its proposed change in the `margin.change` property.
 * 1b. Seeds the plant records around them (backend/records.ts): incident
 *    work items, links, and a datasheet page per equipment in Confluence.
 * 2. Finds or creates the Margin MOC workflow (backend/mocSetup.ts), attaches
 *    Margin's validators: on that workflow, the design-limit check on Approve
 *    and the close check on Close; on the project's other
 *    workflows, the design-limit check on every transition into a DONE status.
 * 2b. Moves the change work type of the MOC project onto the MOC workflow, if
 *    the project still has the template workflow it was created with.
 * With MARGIN_PLANT_SOURCE=sql, first creates and seeds the Forge SQL
 * equipment register (see plantSource.ts).
 * 2c. Runs the daily C4 clock once (clock.ts), which also writes each open
 *    item's searchable verdict (issue property `margin`), so JQL on the verdict
 *    works from the first minute, before anyone opens an item.
 * 3. In a development install with MARGIN_SELFTEST=on, tries the approval on
 *    both demo items as the app and logs what Jira answered: the gate check.
 *
 * The lifecycle trigger has 25 s, too little for a fresh site, so `run` only
 * queues the job and `consume` (the margin-setup queue consumer, 300 s) does
 * steps 0 to 3. Every step logs and carries on; a failure never breaks the
 * install, and a failed step is retried a minute later.
 * Nothing here deletes anything, so a reinstall reuses the project and items.
 * The project key defaults to MOC (set MARGIN_PROJECT_KEY to change it).
 */

import { route } from "@forge/api";
import { type AsyncEvent, InvocationError, InvocationErrorCode, Queue } from "@forge/events";
import { appId } from "./app.ts";
import { DEMO_CHANGES } from "./core/demo.ts";
import { APPROVAL_PATH, MOC_WORKFLOW_NAME, gateTransitions } from "./core/mocWorkflow.ts";
import { type ForgeRule, type Placement, type StatusRead, type WfRead, findOurRule, withValidator, withValidators } from "./core/workflow.ts";
import { JiraError, jiraJson, writeChangeProperty } from "./jira.ts";
import { runClock } from "./clock.ts";
import { assignMocWorkflow, ensureMocWorkflow } from "./mocSetup.ts";
import { plantSource, seedPlantIfEmpty } from "./plantSource.ts";
import { seedRecords } from "./records.ts";

export const VALIDATOR_MODULE_KEY = "margin-change-validator";
export const CLOSE_VALIDATOR_MODULE_KEY = "margin-close-validator";

interface Project {
  id: string;
  key: string;
  issueTypes: { id: string; name: string; subtask: boolean }[];
}

function projectKey(): string {
  return (process.env["MARGIN_PROJECT_KEY"] ?? "MOC").trim();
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

/** The work type plant changes are filed as: a Task, or else the first standard type. */
export function changeType(project: Project): { id: string; name: string } {
  const type = project.issueTypes.find((t) => !t.subtask && /task/i.test(t.name)) ?? project.issueTypes.find((t) => !t.subtask);
  if (!type) throw new Error(`project ${project.key} has no standard work type`);
  return type;
}

/** Create (or find) the demo work items. Returns slot → issue key. */
export async function seedDemoChanges(project: Project): Promise<Record<string, string>> {
  // The keys live in a project property, not app storage: app storage is
  // wiped on uninstall, a project property is not, so a reinstall reuses the
  // same demo items instead of creating new ones.
  const known = await readDemoKeys(project.key);
  const type = changeType(project);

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

/**
 * Attach Margin's validators to the project's workflows, and to any workflow
 * named in `extra` (the MOC workflow, before a project uses it).
 */
export async function wireValidator(project: Project, extra: string[] = []): Promise<string[]> {
  const schemes = await jiraJson<{ values: { workflowScheme: { defaultWorkflow?: string; issueTypeMappings?: Record<string, string> } }[] }>(
    route`/rest/api/3/workflowscheme/project?projectId=${project.id}`,
  );
  const names = new Set<string>();
  for (const v of schemes.body.values) {
    if (v.workflowScheme.defaultWorkflow) names.add(v.workflowScheme.defaultWorkflow);
    for (const n of Object.values(v.workflowScheme.issueTypeMappings ?? {})) names.add(n);
  }
  if (names.size === 0) throw new Error(`no workflow found for project ${project.key}`);
  for (const n of extra) names.add(n);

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
    let update: ReturnType<typeof withValidators>;
    if (wf.name === MOC_WORKFLOW_NAME) {
      const gates = gateTransitions(wf, read.body.statuses);
      const placements: Placement[] = [{ rule, transitionIds: gates.approval }];
      const close = findOurRule(caps.body.forgeRules ?? [], CLOSE_VALIDATOR_MODULE_KEY, appId());
      if (close) placements.push({ rule: close, transitionIds: gates.close });
      else report.push(`${wf.name}: Margin close check not offered by Jira for this workflow`);
      update = withValidators(wf, read.body.statuses, placements);
    } else {
      update = withValidator(wf, read.body.statuses, rule);
    }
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

interface IssueTransition {
  id: string;
  name: string;
  to: { name?: string; statusCategory: { key: string } };
}

async function transitionsOf(key: string): Promise<IssueTransition[]> {
  return (await jiraJson<{ transitions: IssueTransition[] }>(route`/rest/api/3/issue/${key}/transitions`)).body.transitions;
}

async function take(key: string, t: IssueTransition): Promise<void> {
  await jiraJson(route`/rest/api/3/issue/${key}/transitions`, { method: "POST", body: { transition: { id: t.id } } });
}

/**
 * Development gate check: try to approve both demo items as the app and log
 * Jira's answer. On the MOC workflow it walks Draft → Technical review →
 * Hazard review → Approved; elsewhere it takes the transition into Done.
 * Change #2 is moved back afterwards so the demo can be re-run.
 */
export async function selfTest(keys: Record<string, string>): Promise<void> {
  for (const slot of ["change-1", "change-2"]) {
    const key = keys[slot];
    if (!key) continue;
    let ts = await transitionsOf(key);
    const moc = ts.some((t) => APPROVAL_PATH.includes(t.name));
    try {
      if (moc) {
        for (let step = 0; step < APPROVAL_PATH.length; step++) {
          const next = ts.find((t) => APPROVAL_PATH.includes(t.name));
          if (!next) break;
          await take(key, next);
          console.log(`selftest ${slot} ${key} → "${next.name}": allowed`);
          ts = await transitionsOf(key);
        }
        const back = ts.find((t) => t.name === "Return to draft");
        if (back) {
          await take(key, back);
          console.log(`selftest ${slot} ${key}: moved back to Draft`);
        }
        continue;
      }
      const done = ts.find((x) => x.to.statusCategory.key === "done");
      const back = ts.find((x) => x.to.statusCategory.key === "new");
      if (!done) {
        console.log(`selftest ${slot} ${key}: no transition to done available`);
        continue;
      }
      await take(key, done);
      console.log(`selftest ${slot} ${key} → "${done.name}": allowed`);
      if (back) {
        await take(key, back);
        console.log(`selftest ${slot} ${key}: moved back to "${back.name}"`);
      }
    } catch (e) {
      console.log(`selftest ${slot} ${key}: refused or failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export const PROJECT_NAME = "Plant Changes";

/** Company-managed templates, in order of preference. Kanban gives the simplified workflow the validator is attached to. */
export const PROJECT_TEMPLATES = [
  { projectTypeKey: "software", projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic" },
  { projectTypeKey: "business", projectTemplateKey: "com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking" },
] as const;

interface LifecycleEvent {
  eventType?: string;
  /** Set on avi:forge:installed:app. */
  installerAccountId?: string;
  /** Set on avi:forge:upgraded:app. */
  upgraderAccountId?: string;
}

async function readProject(key: string): Promise<Project | undefined> {
  try {
    return (await jiraJson<Project>(route`/rest/api/3/project/${key}`)).body;
  } catch (e) {
    if (e instanceof JiraError && e.status === 404) return undefined;
    throw e;
  }
}

/**
 * Return the project, creating it when the site has none. The lead is the
 * admin named in the lifecycle event (only an admin can install or upgrade an
 * app); with no admin named, nothing is created. Needs manage:jira-configuration
 * and the Administer Jira permission, which the app already has to edit workflows.
 */
export async function findOrCreateProject(key: string, event: LifecycleEvent): Promise<Project> {
  const found = await readProject(key);
  if (found) return found;

  const lead = event.installerAccountId ?? event.upgraderAccountId;
  if (!lead) {
    throw new Error(
      `project ${key} does not exist and the event names no admin account to lead it. ` +
        `Create a company-managed project with key ${key}, then reinstall Margin (see INSTALL.md).`,
    );
  }

  // Project names are unique on a site too; if another project already has
  // the name, the key makes it unique.
  const names = [PROJECT_NAME, `${PROJECT_NAME} (${key})`];
  const refusals: string[] = [];
  for (const template of PROJECT_TEMPLATES) {
    for (const name of names) {
      try {
        await jiraJson(route`/rest/api/3/project`, {
          method: "POST",
          body: {
            key,
            name,
            description: "Plant changes checked by Margin against recorded design limits before approval.",
            leadAccountId: lead,
            assigneeType: "UNASSIGNED",
            ...template,
          },
        });
        console.log(`setup: created project ${key} "${name}" (${template.projectTypeKey}, company-managed), lead ${lead}`);
        const project = await readProject(key);
        if (!project) throw new Error(`project ${key} was created but cannot be read back`);
        return project;
      } catch (e) {
        if (!(e instanceof JiraError && e.status === 400)) throw e;
        refusals.push(`${template.projectTypeKey} "${name}": ${e.message}`);
        if (!e.message.includes("projectName")) break; // refused for another reason: try the next template
      }
    }
  }
  throw new Error(
    `could not create project ${key}: ${refusals.join(" | ")}. ` +
      `If the key is taken by a project in the trash, restore or purge it; otherwise create a company-managed project ` +
      `with key ${key} by hand and reinstall Margin (see INSTALL.md).`,
  );
}

/** The handler's second argument: which installation (Jira or Confluence site) the event is for. */
interface TriggerContext {
  installContext?: string;
}

export function isConfluenceInstall(context: TriggerContext | undefined): boolean {
  return /^ari:cloud:confluence:/.test(context?.installContext ?? "");
}

/**
 * Time limits for one setup run. The lifecycle trigger stops after 25 s, which
 * a fresh site does not fit in (project, items, records, workflow, scheme
 * switch); so the trigger only queues the work, and the queue consumer
 * (timeoutSeconds 300 in manifest.yml) does it. The trigger limits are kept
 * for the fallback that runs setup in the trigger when the queue refuses.
 */
export interface SetupLimits {
  /** Stop waiting for the workflow-scheme switch this long after setup began. */
  budgetMs: number;
  /** Skip the development self-test (about 7 s) when setup has used more than this. */
  selfTestLatestStartMs: number;
  /** What the log calls the limit, for the skip message. */
  label: string;
}

export const TRIGGER_LIMITS: SetupLimits = { budgetMs: 20_000, selfTestLatestStartMs: 15_000, label: "25 s (lifecycle trigger)" };
export const CONSUMER_LIMITS: SetupLimits = { budgetMs: 240_000, selfTestLatestStartMs: 240_000, label: "300 s (queue consumer)" };

export const SETUP_QUEUE = "margin-setup";

/**
 * Do the whole setup once. Every step logs and carries on; a failure never
 * breaks the install. Returns the steps that failed, so the queue consumer can
 * ask for a retry (every step reuses what an earlier run made).
 */
export async function runSetup(ev: LifecycleEvent, limits: SetupLimits = CONSUMER_LIMITS): Promise<string[]> {
  const started = Date.now();
  const key = projectKey();
  const failed: string[] = [];
  if (plantSource() === "sql") {
    try {
      console.log(`setup: equipment register seeded with ${await seedPlantIfEmpty()} item(s)`);
    } catch (e) {
      failed.push("register");
      console.error(`setup: equipment register: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  let project: Project;
  try {
    project = await findOrCreateProject(key, ev);
  } catch (e) {
    console.error(`setup: ${e instanceof Error ? e.message : String(e)}`);
    return [...failed, "project"];
  }

  let keys: Record<string, string> = {};
  try {
    keys = await seedDemoChanges(project);
    console.log(`setup: demo changes ${JSON.stringify(keys)}`);
  } catch (e) {
    failed.push("demo changes");
    console.error(`setup: seeding failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (Object.keys(keys).length > 0) await seedRecords(project, keys);

  let mocWorkflow = false;
  try {
    for (const line of await ensureMocWorkflow()) console.log(`setup: ${line}`);
    mocWorkflow = true;
  } catch (e) {
    failed.push("MOC workflow");
    console.error(`setup: the MOC workflow could not be created: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Validators go on before the project moves to the MOC workflow, so its
  // gates are in place the moment the first item lands on it.
  try {
    for (const line of await wireValidator(project, mocWorkflow ? [MOC_WORKFLOW_NAME] : [])) console.log(`setup: ${line}`);
  } catch (e) {
    failed.push("validators");
    console.error(`setup: wiring the validator failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Only the demo project, seeded by Margin, is moved onto the MOC workflow.
  if (mocWorkflow && Object.keys(keys).length > 0) {
    try {
      for (const line of await assignMocWorkflow(project, changeType(project).id, started + limits.budgetMs)) console.log(`setup: ${line}`);
    } catch (e) {
      failed.push("workflow scheme");
      console.error(`setup: moving ${project.key} onto the MOC workflow failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Only the search index: a failure is logged and the next daily run fills it, so it never retries setup.
  try {
    await runClock();
  } catch (e) {
    console.error(`setup: the first C4 clock run (and search property) failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (process.env["MARGIN_SELFTEST"] === "on" && Date.now() - started > limits.selfTestLatestStartMs) {
    console.log(`selftest skipped: setup has used ${((Date.now() - started) / 1000).toFixed(1)} s of its ${limits.label}; it runs on the next upgrade`);
  } else if (process.env["MARGIN_SELFTEST"] === "on") {
    try {
      await selfTest(keys);
    } catch (e) {
      console.error(`selftest failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`setup: finished in ${((Date.now() - started) / 1000).toFixed(1)} s${failed.length ? `; failed: ${failed.join(", ")}` : ""}`);
  return failed;
}

/** The part of the lifecycle event setup needs; it is all that goes on the queue. */
function setupBody(ev: LifecycleEvent): Record<string, string> {
  const body: Record<string, string> = {};
  if (ev.eventType) body["eventType"] = ev.eventType;
  if (ev.installerAccountId) body["installerAccountId"] = ev.installerAccountId;
  if (ev.upgraderAccountId) body["upgraderAccountId"] = ev.upgraderAccountId;
  return body;
}

/**
 * The lifecycle trigger (installed or upgraded). It only puts one setup job on
 * the queue and returns. The queue runs one setup at a time (concurrency limit
 * 1), so a re-sent lifecycle event or a redelivered job waits for the run
 * before it and then reuses everything that run made.
 */
export async function run(event: unknown, context?: TriggerContext): Promise<void> {
  const ev = (event ?? {}) as LifecycleEvent;
  console.log(`setup: ${JSON.stringify(ev.eventType ?? "lifecycle")} for project ${projectKey()} (${context?.installContext ?? "no install context"})`);
  // The app is also installed in Confluence (for the datasheets). That install
  // fires this trigger too, at the same moment as the Jira one on an upgrade;
  // one run per site is enough, and two at once could seed twice.
  if (isConfluenceInstall(context)) {
    console.log("setup: Confluence installation; the Jira installation does the setup");
    return;
  }
  try {
    const { jobId } = await new Queue({ key: SETUP_QUEUE }).push({
      body: setupBody(ev),
      concurrency: { key: SETUP_QUEUE, limit: 1 },
    });
    console.log(`setup: queued (job ${jobId}); the setup consumer does the work`);
  } catch (e) {
    // Without the queue, do what fits in the trigger; a reinstall finishes it.
    console.error(`setup: could not queue the setup (${e instanceof Error ? e.message : String(e)}); running it here within 25 s`);
    await runSetup(ev, TRIGGER_LIMITS);
  }
}

/** A failed step is retried this many times, a minute apart. */
export const SETUP_RETRIES = 3;
export const SETUP_RETRY_AFTER_S = 60;

/** The queue consumer: the setup itself, with up to 300 s. */
export async function consume(event: AsyncEvent): Promise<InvocationError | void> {
  const attempt = event.retryContext?.retryCount ?? 0;
  console.log(`setup: consumer started (job ${event.jobId}, attempt ${attempt + 1})`);
  const failed = await runSetup((event.body ?? {}) as LifecycleEvent, CONSUMER_LIMITS);
  if (failed.length === 0) return;
  if (attempt >= SETUP_RETRIES) {
    console.error(`setup: giving up after ${attempt + 1} attempts; failed: ${failed.join(", ")}. Uninstall and install again (INSTALL.md)`);
    return;
  }
  console.log(`setup: retrying in ${SETUP_RETRY_AFTER_S} s (failed: ${failed.join(", ")})`);
  return new InvocationError({ retryAfter: SETUP_RETRY_AFTER_S, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST, retryData: { failed } });
}
