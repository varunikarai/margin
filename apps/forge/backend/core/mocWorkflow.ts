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
 *
 * setup.ts does the HTTP; this file only builds bodies and reads answers.
 */

export const MOC_WORKFLOW_NAME = "Margin MOC workflow";
export const MOC_SCHEME_NAME = "Margin MOC workflow scheme";
export const MOC_WORKFLOW_DESCRIPTION =
  "Management of change for plant changes (OSHA 29 CFR 1910.119(l)). Margin checks the change against recorded design limits on Approve, and refuses to Close a temporary change past its approved end.";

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
