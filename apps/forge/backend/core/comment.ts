/**
 * The verdict as a Jira comment (Atlassian Document Format), built from the
 * engine's output only: verdict, headline, every arithmetic line as computed,
 * the data still missing, and the record it came from. Pure.
 */

import type { Assessment } from "./verdict.ts";

type Node = Record<string, unknown>;

const text = (t: string, marks?: Node[]): Node => (marks ? { type: "text", text: t, marks } : { type: "text", text: t });
const para = (...content: Node[]): Node => ({ type: "paragraph", content });

/** The notes of every check that came out NEEDS_DATA: what to add before the check can pass. */
export function missingData(a: Assessment): string[] {
  return a.checks.filter((c) => c.status === "NEEDS_DATA").flatMap((c) => (c.notes.length ? c.notes.map((n) => `${c.checkId}: ${n}`) : [`${c.checkId}: ${c.arithmetic[0] ?? "data missing"}`]));
}

export function verdictComment(a: Assessment, recordId: string | undefined): Node {
  const content: Node[] = [
    para(text("Margin: ", [{ type: "strong" }]), text(a.status, [{ type: "strong" }]), text(` · ${a.allowed ? "may be approved" : "approval refused"}`)),
    para(text(a.headline)),
  ];
  for (const c of a.checks) {
    if (c.arithmetic.length === 0) continue;
    content.push(para(text(`Check ${c.checkId}: ${c.status}`, [{ type: "strong" }])));
    content.push({ type: "codeBlock", content: [text(c.arithmetic.join("\n"))] });
  }
  const missing = missingData(a);
  if (missing.length) {
    content.push(para(text("Data still missing", [{ type: "strong" }])));
    content.push({ type: "bulletList", content: missing.map((m) => ({ type: "listItem", content: [para(text(m))] })) });
  }
  content.push(
    para(
      text(
        `Computed by Margin's deterministic engine ${a.engineVersion} at ${new Date(a.computedAt).toISOString()}` +
          (recordId ? `, verdict record ${recordId}` : "") +
          ". Posted on request; it approves and moves nothing.",
        [{ type: "em" }],
      ),
    ),
  );
  return { type: "doc", version: 1, content };
}
