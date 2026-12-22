/**
 * The two proof views: the whole benchmark, and four published changes, run in
 * the page. Pure: no DOM, so all of it is unit tested.
 *
 * The cases, the gates and what counts as right are the benchmark's own files
 * (benchmark/cases.json, gates.ts); the four changes are the replay's own
 * fixture (replay/real-cases.json). Only the plain-words text about each
 * published change is written here.
 */

import { type Change, type CheckResult, type EngineConfig, type Equipment, type Status, evaluate } from "@margin/engine";
import casesFile from "../../../benchmark/cases.json" with { type: "json" };
import replayFile from "../../../replay/real-cases.json" with { type: "json" };
import { type BenchCase, type Gate, type GateDecision, GATES, shouldRefuse } from "../../../benchmark/gates.ts";
import { ALLOWED_ON_APPROVAL } from "../../forge/backend/core/verdict.ts";

export type GateId = Gate["id"];

// ---------------------------------------------------------------- the 42-case test

/** The three kinds of case, in the order the page shows them. */
export type Group = "refuse" | "data" | "safe";
export const GROUPS: readonly { id: Group; title: string }[] = [
  { id: "refuse", title: "Must be refused" },
  { id: "data", title: "Missing data" },
  { id: "safe", title: "Safe to go on" },
];

export const groupOf = (c: BenchCase): Group => (c.expected.verdict === "BLOCK" ? "refuse" : c.expected.verdict === "NEEDS_DATA" ? "data" : "safe");

const ORDER = GROUPS.map((g) => g.id);

/** Every benchmark case, grouped; the file's own order inside a group. */
export const CASES: readonly BenchCase[] = (casesFile as unknown as { cases: BenchCase[] }).cases
  .map((c, i) => ({ c, i }))
  .sort((a, b) => ORDER.indexOf(groupOf(a.c)) - ORDER.indexOf(groupOf(b.c)) || a.i - b.i)
  .map((x) => x.c);

/** The gates' names on this page, in words a first-time reader knows. */
export const GATE_WORDS: Record<GateId, { name: string; text: string }> = {
  "status-only": { name: "An approver's name", text: "Goes through once someone has signed." },
  checklist: { name: "A completed form", text: "Goes through once every required box is filled." },
  margin: { name: "Margin", text: "Goes through only if the engineering limits hold." },
};

export interface Answer extends GateDecision {
  right: boolean;
}

export interface ProofRow {
  c: BenchCase;
  group: Group;
  answers: Record<GateId, Answer>;
}

export interface Score {
  /** Must be refused, but approved. */
  wronglyApproved: number;
  /** Missing data, but approved. */
  withoutData: number;
  /** Safe, but refused. */
  wronglyRefused: number;
  right: number;
}

export interface Proof {
  rows: ProofRow[];
  sizes: Record<Group, number>;
  scores: Record<GateId, Score>;
}

/** Run every case through every gate. Nothing is stored: each call decides all of them again. */
export function runProof(cases: readonly BenchCase[] = CASES): Proof {
  const sizes: Record<Group, number> = { refuse: 0, data: 0, safe: 0 };
  const scores = Object.fromEntries(
    GATES.map((g) => [g.id, { wronglyApproved: 0, withoutData: 0, wronglyRefused: 0, right: 0 }]),
  ) as Record<GateId, Score>;
  const rows = cases.map((c) => {
    const group = groupOf(c);
    sizes[group]++;
    const answers = Object.fromEntries(
      GATES.map((g) => {
        const d = g.decide(c);
        const right = shouldRefuse(c) === !d.allowed;
        const s = scores[g.id];
        if (right) s.right++;
        else if (group === "refuse") s.wronglyApproved++;
        else if (group === "data") s.withoutData++;
        else s.wronglyRefused++;
        return [g.id, { ...d, right }];
      }),
    ) as Record<GateId, Answer>;
    return { c, group, answers };
  });
  return { rows, sizes, scores };
}

/** The counts published in benchmark/RESULTS.md; a test reads them back from that page. */
export const PUBLISHED: Record<GateId, Score> = {
  "status-only": { wronglyApproved: 16, withoutData: 8, wronglyRefused: 0, right: 18 },
  checklist: { wronglyApproved: 14, withoutData: 7, wronglyRefused: 1, right: 20 },
  margin: { wronglyApproved: 1, withoutData: 0, wronglyRefused: 1, right: 40 },
};

export const matchesPublished = (p: Proof): boolean =>
  (Object.keys(PUBLISHED) as GateId[]).every((id) =>
    (Object.keys(PUBLISHED[id]) as (keyof Score)[]).every((k) => PUBLISHED[id][k] === p.scores[id][k]),
  );

/** A case's title for a list: the change and the year it was made. */
export const caseTitle = (c: BenchCase): string => c.title.replace(/ \((\d{4}) change, [^)]*\)/, " ($1)");

// ---------------------------------------------------------------- published changes

interface ReplayCase {
  id: string;
  plant: Equipment[];
  change: Change;
  config: EngineConfig;
}

const replay = replayFile as unknown as { cases: ReplayCase[]; sources: Record<string, { title: string; url: string }> };

interface Story {
  id: string;
  place: string;
  /** When the change was made. */
  year: string;
  /** What later happened there, with the report's own count. */
  after: string;
  change: string;
  /** What Margin's verdict on it means, and where it stops. */
  says: string;
  source: string;
  pages: string;
}

/** Facts: docs/REAL-CASE-REPLAY.md, each with its page there. */
const STORIES: readonly Story[] = [
  {
    id: "R1-williams-2001-reboiler-valves",
    place: "Williams Olefins, Geismar",
    year: "2001",
    after: "2013: 2 people killed",
    change: "Valves were added to a heat exchanger's pipework. Closing them could trap liquid inside, cut off from its pressure relief.",
    says: "Margin stops and asks. The report does not give two properties of the trapped liquid, so approval is refused until someone records them, or records thermal relief.",
    source: "CSB-WILLIAMS-2016",
    pages: "p.9, p.14, p.41",
  },
  {
    id: "R4-flixborough-1974-reactor-bypass",
    place: "Nypro, Flixborough",
    year: "1974",
    after: "1974: 28 people killed",
    change: "A reactor was taken out and the gap was bridged with a 20 inch pipe, between openings of 28 inches.",
    says: "Margin sends it to review. The size differs from the design on record, so it is not a like-for-like swap. Margin has no check for the strength of the pipe assembly itself.",
    source: "FLIX-1975",
    pages: "paras 41, 61, 62",
  },
  {
    id: "R2-texas-city-1997-blowdown-stack",
    place: "BP Texas City",
    year: "1997",
    after: "2005: 15 people killed",
    change: "A blowdown drum and stack were replaced with a narrower stack. The refinery recorded it as a “replacement in kind”.",
    says: "Margin sends it to review. It compares the sizes and never reads the label, so “replacement in kind” does not get it through.",
    source: "CSB-BP-2007",
    pages: "p.253, p.332",
  },
  {
    id: "R3-texas-city-2004-temporary-trailer",
    place: "BP Texas City",
    year: "2004",
    after: "2005: the same accident",
    change: "An office trailer was placed between two process units for a few months.",
    says: "Margin misses this one. It sees a temporary change still inside its dates. It has no check for where people and buildings are placed.",
    source: "CSB-BP-2007",
    pages: "p.126, p.127",
  },
];

export interface Published extends Story {
  status: Status;
  allowed: boolean;
  results: CheckResult[];
  report: { title: string; url: string };
}

/** Run the four published changes through the engine, as the replay test does. */
export function runPublished(): Published[] {
  return STORIES.map((s) => {
    const c = replay.cases.find((x) => x.id === s.id)!;
    const v = evaluate(c.change, c.plant, c.config);
    return { ...s, status: v.status, allowed: ALLOWED_ON_APPROVAL.has(v.status), results: v.results, report: replay.sources[s.source]! };
  });
}
