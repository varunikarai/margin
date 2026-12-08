/**
 * The plant records seeded next to the demo changes so an item has a real
 * history on the site: past incidents as work items, links between the
 * changes and incidents on the same equipment, and a datasheet page in
 * Confluence for each piece of equipment that links back to its work items.
 *
 * Everything here is plain data and pure builders; backend/records.ts writes
 * it to Jira and Confluence. The datasheet values come from the same plant
 * file the engine reads, so the page and the checks never disagree.
 */

import type { Equipment } from "@margin/engine";

export interface DemoIncident {
  slot: string;
  /** Equipment the incident happened on, named in the summary. */
  tags: string[];
  summary: string;
  description: string;
}

export const DEMO_INCIDENTS: DemoIncident[] = [
  {
    slot: "incident-1",
    tags: ["P-101", "E-101"],
    summary: "Incident 2025-08-14: P-101 tripped on high discharge pressure, E-101 inlet flange weeping",
    description:
      "P-101 tripped on high discharge pressure during a blocked-outlet start-up. E-101's inlet flange wept until the pump stopped. No injury; flange re-torqued. Recorded so later changes on P-101 can see it.",
  },
  {
    slot: "incident-2",
    tags: ["P-101"],
    summary: "Incident 2026-03-02: P-101 mechanical seal leak after a dry run",
    description: "Mechanical seal on P-101 leaked after a short dry run on low suction level. Seal replaced like for like.",
  },
  {
    slot: "incident-3",
    tags: ["E-101"],
    summary: "Incident 2026-06-19: E-101 temporary bypass hose found kinked",
    description: "Walkdown found the temporary bypass hose around E-101 kinked against a support. Hose re-routed.",
  },
];

/** A Jira "Relates" link between two seeded items, by slot. */
export interface DemoLink {
  from: string;
  to: string;
}

/**
 * Each change on a piece of equipment is linked to the incidents on that
 * equipment, and a revisited change is linked to the one it revisits.
 */
export const DEMO_LINKS: DemoLink[] = [
  { from: "change-1", to: "incident-1" },
  { from: "change-4", to: "incident-1" },
  { from: "change-6", to: "incident-1" },
  { from: "change-3", to: "incident-2" },
  { from: "change-5", to: "incident-3" },
  { from: "change-4", to: "change-1" },
  { from: "change-6", to: "change-1" },
];

/** Equipment that gets a datasheet page. */
export const DATASHEET_TAGS = ["P-101", "E-101", "P-102"] as const;

export function datasheetTitle(e: Equipment): string {
  return `${e.tag} datasheet${e.name ? ` · ${e.name}` : ""}`;
}

/** Slots whose items concern a tag: changes by their asset tag, incidents by the tags they name. */
export function slotsForTag(tag: string, changeTags: Record<string, string>): string[] {
  const changes = Object.entries(changeTags)
    .filter(([, t]) => t === tag)
    .map(([slot]) => slot);
  const incidents = DEMO_INCIDENTS.filter((i) => i.tags.includes(tag)).map((i) => i.slot);
  return [...changes, ...incidents];
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain names for the design and change fields, shared with the MOC package page. */
export const FIELD_LABELS: Record<string, string> = {
  suctionPressureMax: "Maximum suction pressure",
  densityMax: "Maximum liquid density",
  shutoffHead: "Shutoff head",
  impellerDiameter: "Impeller diameter",
  impellerDiameterMaxForCasing: "Largest impeller for the casing",
  speed: "Speed",
  designPressure: "Design pressure",
  setPressure: "Set pressure",
  operatingPressureMax: "Maximum operating pressure",
  alarmHigh: "High-pressure alarm (PAH)",
  tripHighHigh: "High-high trip (PAHH)",
};

/**
 * A field's plain name, or the key itself. Own keys only: a field named
 * "constructor" or "toString" (a register or a change can name any field)
 * would otherwise find Object.prototype's function and print its source.
 */
export function fieldLabel(k: string): string {
  return Object.hasOwn(FIELD_LABELS, k) ? FIELD_LABELS[k]! : k;
}

/**
 * The datasheet page body in Confluence storage format: the recorded design
 * values with their source, then links to the work items on this equipment
 * (each link is what puts the page next to the item in the graph).
 */
export function datasheetBody(e: Equipment, items: { key: string; url: string; summary: string }[]): string {
  const rows = Object.entries(e.design ?? {})
    .map(([k, v]) => {
      const source = [v.source, v.ref].filter(Boolean).join(", ");
      return `<tr><td>${esc(fieldLabel(k))}</td><td>${esc(`${v.value} ${v.unit}`)}</td><td>${esc(source)}</td></tr>`;
    })
    .join("");
  const notes: string[] = [];
  if (e.downstream?.length) notes.push(`Discharges to ${e.downstream.join(", ")}.`);
  if (e.reliefBasis?.psvTag) {
    notes.push(`Protected by ${e.reliefBasis.psvTag} (scenarios covered: ${(e.reliefBasis.scenariosCovered ?? []).join(", ") || "none recorded"}).`);
  }
  const links = items.map((i) => `<li><a href="${esc(i.url)}">${esc(i.key)}</a>: ${esc(i.summary)}</li>`).join("");
  return [
    `<p>Design data for <strong>${esc(e.tag)}</strong> (${esc(e.kind)}) as recorded in the plant register. Margin checks proposed changes against these values.</p>`,
    `<table><tbody><tr><th>Quantity</th><th>Value</th><th>Source</th></tr>${rows}</tbody></table>`,
    notes.length ? `<p>${notes.map(esc).join(" ")}</p>` : "",
    `<h2>Changes and incidents on ${esc(e.tag)}</h2>`,
    items.length ? `<ul>${links}</ul>` : "<p>None recorded.</p>",
  ].join("");
}
