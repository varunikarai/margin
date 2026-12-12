/**
 * The Margin MOC workflow, as pure data: the management-of-change lifecycle a
 * plant change moves through, and where Margin's gates sit on it.
 *
 *   Draft → Technical review → Hazard review → Approved → Implemented (PSSR) → Closed
 *
 * with a way back to Draft from each review and from Approved, a Reject from
 * either review, and a Reopen from Rejected. The shape follows OSHA 29 CFR
 * 1910.119(l): the technical basis and the impact on safety and health are
 * reviewed before the change is authorised, and the change is checked again
 * before start-up (the pre-start-up safety review, PSSR, 1910.119(i)).
 *
 * Two gates:
 * - "approval": Margin's design-limit check on the transition into Approved.
 *   BLOCK and NEEDS_DATA are refused, as on the transition into Done before.
 * - "close": on Close, a temporary change that is past its approved end (C4)
 *   is refused. Closing it needs a decision, taken as its own transition:
 *   "Close: temporary change removed" once it is physically out, or
 *   "Extend: new review" back to Technical review, where the approval gate
 *   runs again on the new end date. Jira records who took which, and when.
 *   Close also refuses a change whose approval no longer covers it (the plant
 *   data changed, or the change was edited, since) when the change as it is
 *   now would be refused: it goes back through Approve first.
 *
 * setup.ts does the HTTP; this file only builds bodies and reads answers.
 */

import { type ApprovalState, utc } from "./history.ts";
import type { Assessment } from "./verdict.ts";
import type { StatusRead, WfRead } from "./workflow.ts";

export const MOC_WORKFLOW_NAME = "Margin MOC workflow";
export const MOC_SCHEME_NAME = "Margin MOC workflow scheme";
export const MOC_WORKFLOW_DESCRIPTION =
  "Management of change for plant changes (OSHA 29 CFR 1910.119(l)). Margin checks the change against recorded design limits on Approve. Close refuses a temporary change past its approved end, and a change that would now be refused on plant data or a change edited since its approval.";

export type Category = "TODO" | "IN_PROGRESS" | "DONE";
export type Gate = "approval" | "close";

export interface MocStatus {
  key: string;
  name: string;
  category: Category;
  description: string;
  /** Fixed reference inside the create request (Jira assigns the status id). */
  ref: string;
  layout: { x: number; y: number };
}

export const MOC_STATUSES: readonly MocStatus[] = [
  {
    key: "draft",
    name: "Draft",
    category: "TODO",
    description: "The change is being written up: what changes, why, and the new values.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000001",
    layout: { x: 0, y: 0 },
  },
  {
    key: "technical",
    name: "Technical review",
    category: "IN_PROGRESS",
    description: "Engineering checks the technical basis of the change.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000002",
    layout: { x: 220, y: 0 },
  },
  {
    key: "hazard",
    name: "Hazard review",
    category: "IN_PROGRESS",
    description: "The impact on safety and health is reviewed before the change is authorised.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000003",
    layout: { x: 440, y: 0 },
  },
  {
    key: "approved",
    name: "Approved",
    category: "IN_PROGRESS",
    description: "Authorised. Margin checked the change against recorded design limits on the way in.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000004",
    layout: { x: 660, y: 0 },
  },
  {
    key: "implemented",
    name: "Implemented (PSSR)",
    category: "IN_PROGRESS",
    description: "The change is in the plant; the pre-start-up safety review is under way.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000005",
    layout: { x: 880, y: 0 },
  },
  {
    key: "closed",
    name: "Closed",
    category: "DONE",
    description: "The change is complete and its records are updated.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000006",
    layout: { x: 1100, y: 0 },
  },
  {
    key: "rejected",
    name: "Rejected",
    category: "DONE",
    description: "The change was turned down in review.",
    ref: "6d1f6a52-8b1e-4c5e-9a10-0c4f0a000007",
    layout: { x: 440, y: 180 },
  },
];

export interface MocTransition {
  id: string;
  name: string;
  description: string;
  type: "INITIAL" | "DIRECTED";
  /** Status keys it starts from; empty for the initial transition. */
  from: readonly string[];
  to: string;
  gate?: Gate;
}

export const MOC_TRANSITIONS: readonly MocTransition[] = [
  { id: "1", name: "Create", description: "", type: "INITIAL", from: [], to: "draft" },
  { id: "11", name: "Submit for technical review", description: "", type: "DIRECTED", from: ["draft"], to: "technical" },
  { id: "21", name: "Send to hazard review", description: "", type: "DIRECTED", from: ["technical"], to: "hazard" },
  {
    id: "31",
    name: "Approve",
    description: "Margin checks the change against recorded design limits and refuses BLOCK and NEEDS_DATA.",
    type: "DIRECTED",
    from: ["hazard"],
    to: "approved",
    gate: "approval",
  },
  { id: "41", name: "Mark implemented", description: "Start the pre-start-up safety review.", type: "DIRECTED", from: ["approved"], to: "implemented" },
  {
    id: "51",
    name: "Close",
    description: "Margin refuses to close a temporary change past its approved end, or a change that would now be refused after the plant data or the change changed since approval.",
    type: "DIRECTED",
    from: ["implemented"],
    to: "closed",
    gate: "close",
  },
  {
    id: "61",
    name: "Close: temporary change removed",
    description: "Decision: the temporary change has been removed and the plant restored.",
    type: "DIRECTED",
    from: ["implemented"],
    to: "closed",
  },
  {
    id: "71",
    name: "Extend: new review",
    description: "Decision: keep the temporary change longer; it goes through review again with its new end date.",
    type: "DIRECTED",
    from: ["implemented"],
    to: "technical",
  },
  { id: "81", name: "Return to draft", description: "Send the change back for more information.", type: "DIRECTED", from: ["technical", "hazard", "approved"], to: "draft" },
  { id: "91", name: "Reject", description: "", type: "DIRECTED", from: ["technical", "hazard"], to: "rejected" },
  { id: "101", name: "Reopen", description: "", type: "DIRECTED", from: ["rejected"], to: "draft" },
];

/** The forward path from Draft to Approved, by transition name (used by the development self-test). */
export const APPROVAL_PATH: readonly string[] = ["Submit for technical review", "Send to hazard review", "Approve"];

function statusByKey(key: string): MocStatus {
  const s = MOC_STATUSES.find((x) => x.key === key);
  if (!s) throw new Error(`no MOC status ${key}`);
  return s;
}

/** A status that exists on the site, as GET /rest/api/3/statuses/search returns it. */
export interface SiteStatus {
  id: string;
  name: string;
  statusCategory: Category;
  description?: string;
  scope?: { type?: string };
}

export interface StatusPlan {
  /** The statuses for the create request: existing ones by id, unchanged; new ones by name. */
  statuses: { id?: string; name: string; statusCategory: Category; statusReference: string; description: string }[];
  /** What a person should know, e.g. an existing status whose category differs from ours. */
  notes: string[];
}

/**
 * Reuse a global status that already has our name (status names are unique
 * on a site), and never change it: its name, category and description go back
 * exactly as they are, so other projects' workflows see no difference.
 */
export function planStatuses(site: SiteStatus[]): StatusPlan {
  const global = site.filter((s) => s.scope?.type === undefined || s.scope.type === "GLOBAL");
  const notes: string[] = [];
  const statuses = MOC_STATUSES.map((m) => {
    const found = global.find((s) => s.name.trim().toLowerCase() === m.name.toLowerCase());
    if (!found) return { name: m.name, statusCategory: m.category, statusReference: m.ref, description: m.description };
    if (found.statusCategory !== m.category) {
      notes.push(`status "${found.name}" already exists as ${found.statusCategory} (Margin would use ${m.category}); reused unchanged`);
    }
    return { id: found.id, name: found.name, statusCategory: found.statusCategory, statusReference: m.ref, description: found.description ?? "" };
  });
  return { statuses, notes };
}

/** The body for POST /rest/api/3/workflows/create. Validators are added afterwards, through the same path as every workflow. */
export function mocCreateBody(site: SiteStatus[]) {
  const plan = planStatuses(site);
  return {
    body: {
      scope: { type: "GLOBAL" as const },
      statuses: plan.statuses,
      workflows: [
        {
          name: MOC_WORKFLOW_NAME,
          description: MOC_WORKFLOW_DESCRIPTION,
          startPointLayout: { x: -120, y: 0 },
          statuses: MOC_STATUSES.map((s) => ({ statusReference: s.ref, layout: s.layout, properties: {} })),
          transitions: MOC_TRANSITIONS.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            type: t.type,
            toStatusReference: statusByKey(t.to).ref,
            links: t.from.map((f) => ({ fromStatusReference: statusByKey(f).ref })),
            actions: [],
            validators: [],
            triggers: [],
            properties: {},
          })),
        },
      ],
    },
    notes: plan.notes,
  };
}

/**
 * Find the gated transitions in the workflow as Jira returns it. Matched by
 * transition name and target status name, never by id alone, so a workflow
 * someone edited by hand is read as it now is. Throws when a gate's
 * transition is gone: then there is nowhere safe to put the check.
 */
export function gateTransitions(wf: WfRead, statuses: StatusRead[]): Record<Gate, Set<string>> {
  const nameOf = new Map(statuses.map((s) => [s.statusReference, s.name.toLowerCase()]));
  const out: Record<Gate, Set<string>> = { approval: new Set(), close: new Set() };
  for (const def of MOC_TRANSITIONS) {
    if (!def.gate) continue;
    const target = statusByKey(def.to).name.toLowerCase();
    for (const t of wf.transitions) {
      if (t.type === "INITIAL" || t.toStatusReference === undefined) continue;
      if ((t.name ?? "").trim().toLowerCase() === def.name.toLowerCase() && nameOf.get(t.toStatusReference) === target) out[def.gate].add(t.id);
    }
  }
  if (out.approval.size === 0) throw new Error(`workflow ${wf.name ?? wf.id} has no "Approve" transition into Approved`);
  if (out.close.size === 0) throw new Error(`workflow ${wf.name ?? wf.id} has no "Close" transition into Closed`);
  return out;
}

/**
 * The statuses of the Jira templates Margin creates the project with: the
 * Kanban software template (Backlog, Selected for Development, In Progress,
 * Done, as read on the dev site) and the business task-tracking template
 * (To Do, In Progress, Done).
 */
export const TEMPLATE_STATUS_NAMES: ReadonlySet<string> = new Set(["backlog", "selected for development", "to do", "in progress", "done"]);

/**
 * True when the project's workflow uses only template statuses: the demo
 * setup, which Margin may replace. A project whose workflow someone has
 * shaped is left alone.
 */
export function isTemplateSetup(statuses: StatusRead[]): boolean {
  return statuses.length > 0 && statuses.every((s) => TEMPLATE_STATUS_NAMES.has(s.name.trim().toLowerCase()));
}

/** Where items in each old status category go when the project moves to the MOC workflow. */
export const CATEGORY_TO_MOC: Readonly<Record<Category, string>> = {
  TODO: "draft",
  IN_PROGRESS: "technical",
  // Under the old workflow the gate sat on the transition into Done, so Done meant approved.
  DONE: "approved",
};

/**
 * The status mappings for POST /rest/api/3/workflowscheme/project/switch:
 * every old status of the issue type, to a MOC status by its category.
 */
export function statusMappings(old: StatusRead[], moc: { id: string; name: string }[]): { oldStatusId: string; newStatusId: string }[] {
  const idOf = new Map(moc.map((s) => [s.name.toLowerCase(), s.id]));
  return old
    .filter((s) => s.id !== undefined)
    .map((s) => {
      const name = statusByKey(CATEGORY_TO_MOC[s.statusCategory]).name;
      const id = idOf.get(name.toLowerCase());
      if (!id) throw new Error(`MOC status "${name}" not found on the site`);
      return { oldStatusId: s.id as string, newStatusId: id };
    });
}

export interface CloseDecision {
  allowed: boolean;
  message?: string;
}

/**
 * The close gate, read from the engine's assessment of the change as it is
 * now. C4 decides first, exactly as before. Then the approval: the design
 * limits were checked on Approve, so they decide again here only when that
 * approval no longer covers the change (the plant data changed, or the change
 * itself was edited, since) and the change as it is now would be refused.
 * Fails closed: a change that cannot be read, or a temporary change with no
 * end date, is refused too.
 */
/** "4 days " from the clock's own arithmetic, for the flag's first line; empty when it does not say. */
const overdue = (why: string) => {
  const n = /(\d+) days? overdue/.exec(why)?.[1];
  return n ? `${n} ${n === "1" ? "day" : "days"} ` : "";
};

export function closeGate(a: Assessment, approval?: ApprovalState): CloseDecision {
  const input = a.checks.find((c) => c.checkId === "INPUT");
  if (input) {
    return {
      allowed: false,
      message: `Margin: the change on ${a.changeId} cannot be read (${input.arithmetic[0] ?? a.headline}), so it cannot tell whether a temporary change is past its end. Fix the change in the Margin panel, or close with "Close: temporary change removed".`,
    };
  }
  const c4 = a.checks.find((c) => c.checkId === "C4");
  if (!c4 || c4.status === "PASS") return reapprovalGate(a, approval);
  const why = c4.arithmetic.join(" ");
  if (c4.status === "BLOCK") {
    return {
      allowed: false,
      message:
        `Refused by Margin: this temporary change is ${overdue(why)}past its approved end, so it cannot simply be closed. ` +
        `Choose "Close: temporary change removed" once it is out, or "Extend: new review".\n\n` +
        `Margin: C4 BLOCK. ${why} Decide: "Close: temporary change removed" once it is out and the plant is restored, or "Extend: new review" to review it again with a new end date.`,
    };
  }
  return {
    allowed: false,
    message: `Margin: C4 ${c4.status}. ${why} Record the approved end date in the Margin panel, or close with "Close: temporary change removed".`,
  };
}

/**
 * An approved change that is no longer covered by its approval, and that would
 * now be refused, goes back through Approve before it closes; so does a refused
 * change with no approval on record. A register import
 * that lowers a design limit after approval is the case this catches.
 */
function reapprovalGate(a: Assessment, approval?: ApprovalState): CloseDecision {
  const ap = approval?.approved;
  if (a.allowed) return { allowed: true };
  // No approval in the history Close reads, and the change would be refused now. Close reads an
  // item's newest 50 runs and every check by key adds one, so 50 checks pushed an approval out of
  // reach: after a register import lowered a limit, a BLOCK closed as if never approved. An
  // approval of the same change on the same plant data would give the same verdict, so a refused
  // change with no approval in reach goes back through Approve too.
  if (!ap) {
    return {
      allowed: false,
      message:
        `Margin: no approval of ${a.changeId} is in the verdict history Close reads, and checked now it is ${a.status}: ${a.headline} ` +
        `It cannot be closed. Take "Extend: new review" to send it back to Technical review, and the approval check runs again on the change and plant data as they are now.`,
    };
  }
  if (!(approval.plantChanged || approval.changeEdited)) return { allowed: true };
  const what = [approval.plantChanged && "the plant data has changed", approval.changeEdited && "the change itself was edited"]
    .filter((w): w is string => Boolean(w))
    .join(" and ");
  return {
    allowed: false,
    message:
      `Margin: ${a.changeId} was approved ${utc(ap.at)} as ${ap.status}, but since then ${what}. ` +
      `Checked now, it is ${a.status}: ${a.headline} That approval no longer covers it, so it cannot be closed. ` +
      `It must go back through Approve: take "Extend: new review" to send it back to Technical review, and the approval check runs again on the change and plant data as they are now.`,
  };
}
