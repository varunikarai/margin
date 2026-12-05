/**
 * Wiring the Margin validator into a Jira workflow, as pure data transforms.
 *
 * Jira's bulk workflow API reads a workflow as JSON and takes the whole
 * workflow back on update. These functions take the read shape, add our
 * validator to every transition into a DONE-category status (the approval),
 * and build the update body. setup.ts does the HTTP.
 */

export interface RuleConfig {
  id?: string;
  ruleKey: string;
  parameters?: Record<string, unknown>;
}

export interface WfTransition {
  id: string;
  name?: string;
  type?: "INITIAL" | "GLOBAL" | "DIRECTED";
  toStatusReference?: string;
  validators?: RuleConfig[];
  conditions?: unknown;
  [k: string]: unknown;
}

export interface WfStatusRef {
  statusReference: string;
  layout?: unknown;
  properties?: Record<string, unknown>;
  approvalConfiguration?: unknown;
  deprecated?: boolean;
}

export interface WfRead {
  id: string;
  name?: string;
  description?: string;
  isEditable?: boolean;
  version: { id: string; versionNumber: number };
  statuses: WfStatusRef[];
  transitions: WfTransition[];
  startPointLayout?: unknown;
  loopedTransitionContainerLayout?: unknown;
}

export interface StatusRead {
  id?: string;
  name: string;
  statusCategory: "TODO" | "IN_PROGRESS" | "DONE";
  statusReference: string;
  description?: string;
}

export interface ForgeRule {
  id: string;
  ruleKey: string;
  ruleType?: string;
  name?: string;
}

/** Find our validator among the rules Jira offers for this workflow. */
export function findOurRule(rules: ForgeRule[], moduleKey: string, appId?: string): ForgeRule | undefined {
  return rules.find(
    (r) =>
      (r.ruleType === undefined || r.ruleType === "Validator") &&
      r.id.endsWith(`/static/${moduleKey}`) &&
      (appId === undefined || r.id.includes(appId)),
  );
}

function hasRule(t: WfTransition, ruleId: string): boolean {
  return (t.validators ?? []).some((v) => v.parameters?.["key"] === ruleId);
}

/** Transitions into a DONE-category status: the approval step the validator guards. */
export function approvalTransitions(wf: WfRead, statuses: StatusRead[]): WfTransition[] {
  const done = new Set(statuses.filter((s) => s.statusCategory === "DONE").map((s) => s.statusReference));
  return wf.transitions.filter((t) => t.type !== "INITIAL" && t.toStatusReference !== undefined && done.has(t.toStatusReference));
}

/** A validator to place, and the transitions it goes on. */
export interface Placement {
  rule: ForgeRule;
  transitionIds: ReadonlySet<string>;
}

/**
 * The update body that adds our validator to every approval transition, or
 * undefined when every one of them already has it (setup is idempotent).
 */
export function withValidator(wf: WfRead, statuses: StatusRead[], rule: ForgeRule) {
  const targets = new Set(approvalTransitions(wf, statuses).map((t) => t.id));
  if (targets.size === 0) throw new Error(`workflow ${wf.name ?? wf.id} has no transition into a DONE status`);
  return withValidators(wf, statuses, [{ rule, transitionIds: targets }]);
}

/**
 * The update body that puts each validator on its transitions, or undefined
 * when every one is already there. Validators already on a transition stay,
 * in their order; ours go after them.
 */
export function withValidators(wf: WfRead, statuses: StatusRead[], placements: Placement[]) {
  const ids = new Set(wf.transitions.map((t) => t.id));
  for (const p of placements) {
    for (const id of p.transitionIds) {
      if (!ids.has(id)) throw new Error(`workflow ${wf.name ?? wf.id} has no transition ${id}`);
    }
  }
  const toAdd = (t: WfTransition) => placements.filter((p) => p.transitionIds.has(t.id) && !hasRule(t, p.rule.id)).map((p) => p.rule);
  const missing = wf.transitions.filter((t) => toAdd(t).length > 0);
  if (missing.length === 0) return undefined;

  const transitions = wf.transitions.map((t) => {
    const out: WfTransition = { ...t };
    // The read shape may carry an empty conditions object; the update shape
    // requires `operation` whenever conditions are sent.
    const c = out.conditions as { operation?: string } | null | undefined;
    if (!c || !c.operation) delete out.conditions;
    const rules = toAdd(t);
    if (rules.length > 0) {
      out.validators = [...(t.validators ?? []), ...rules.map((r) => ({ ruleKey: r.ruleKey, parameters: { key: r.id } }))];
    }
    return out;
  });

  const used = new Set(wf.statuses.map((s) => s.statusReference));
  return {
    statuses: statuses
      .filter((s) => used.has(s.statusReference))
      .map((s) => ({
        ...(s.id !== undefined ? { id: s.id } : {}),
        name: s.name,
        statusCategory: s.statusCategory,
        statusReference: s.statusReference,
        description: s.description ?? "",
      })),
    workflows: [
      {
        id: wf.id,
        version: wf.version,
        ...(wf.description !== undefined ? { description: wf.description } : {}),
        ...(wf.startPointLayout ? { startPointLayout: wf.startPointLayout } : {}),
        ...(wf.loopedTransitionContainerLayout ? { loopedTransitionContainerLayout: wf.loopedTransitionContainerLayout } : {}),
        statuses: wf.statuses.map((s) => ({
          statusReference: s.statusReference,
          properties: s.properties ?? {},
          ...(s.layout ? { layout: s.layout } : {}),
          ...(s.approvalConfiguration ? { approvalConfiguration: s.approvalConfiguration } : {}),
        })),
        transitions,
      },
    ],
    added: missing.map((t) => t.name ?? t.id),
  };
}
