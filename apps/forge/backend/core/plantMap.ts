/**
 * The weakest-link plant map: the pressure path a change puts load on, drawn
 * from the engine's own result and trace plus the plant register. Pure: no
 * Forge APIs, so all of it is unit tested.
 *
 * Nothing here is computed. Every number on the map is a number "show the
 * maths" shows (an input as recorded, or a result the engine returned), and
 * every node's colour is a decision the engine made and wrote in its trace:
 *
 * - C2 writes one line per downstream item ("E-101 design pressure ...:
 *   ... → EXCEEDED", "→ OK", "→ vendor curve required") and one line for the
 *   items with no design pressure on record. An item takes its colour from its
 *   own line; anything not "→ OK" is never green.
 * - C5 writes one line per downstream item ("E-101: ..."). A relief valve
 *   takes its colour only when that line names it; otherwise C5 did not call on
 *   it for this change and it stays neutral.
 * - C6 decides for the one line it checks.
 *
 * The register gives only the shape: which items a pump feeds (`downstream`)
 * and which relief valve protects each (`reliefBasis.psvTag`). A value read
 * from the register because no check read it is marked as such.
 *
 * Where there is no pressure path (a temporary-change clock, a change on an
 * item with nothing to trace, an input problem), the map is null and the panel
 * draws nothing.
 */

import type { Equipment, Measured, Status } from "@margin/engine";
import type { MathsValue } from "./maths.ts";
import type { Assessment, CheckLine } from "./verdict.ts";

/** A node's colour: one of the panel's four status colours, or neutral when no check decided on it. */
export type MapTone = Status | "NEUTRAL";

export interface MapNode {
  tag: string;
  /** The register's kind (pump, exchanger, vessel, psv, line), or "unknown" for a tag not in the register. */
  kind: string;
  /** 0 the pressure source, 1 the items it feeds, 2 their relief valves. */
  column: 0 | 1 | 2;
  row: number;
  tone: MapTone;
  /** On the failing chain: drawn red and bold. */
  failing: boolean;
  /** The decision in words, so colour is never the only signal ("EXCEEDED", "WITHIN"). None when neutral. */
  word?: string;
  /** Short lines under the tag, every number as "show the maths" has it ("design 10.00 barg"). */
  lines: string[];
  /** What a click on the node shows: the inputs (and results) with their sources, as "show the maths" lists them. */
  inputs: MathsValue[];
  /** Where those inputs come from: the check that read them, or "register" when no check did. */
  from: string;
}

export interface MapEdge {
  from: string;
  to: string;
  /** flow: the discharge line from the pump; relief: an item to the valve that protects it. */
  kind: "flow" | "relief";
  failing: boolean;
}

export interface PlantMap {
  /** The check the path is drawn from. */
  checkId: "C2" | "C6";
  title: string;
  nodes: MapNode[];
  edges: MapEdge[];
  /** One plain sentence under the diagram: "P-101 at shutoff can reach 10.80 barg; E-101 is rated 10.00 barg." */
  line: string;
}

const f2 = (x: number) => x.toFixed(2);

/**
 * A result as the gauge shows it: the exact number from the assessment's limit
 * line for this check when it has one, else the six-figure result "show the
 * maths" lists. The two agree to two decimals.
 */
function resultValue(a: Assessment, c: CheckLine, name: string): { value: number; unit: string } | undefined {
  const r = c.maths.results.find((v) => v.name === name);
  if (!r) return undefined;
  const lim = a.limits.find((l) => l.checkId === c.checkId && l.unit === r.unit);
  return { value: lim ? lim.value : Number(r.value), unit: r.unit };
}

const input = (c: CheckLine | undefined, name: string) => c?.maths.inputs.find((v) => v.name === name);

/** A register value shown on the map because no check read it, labelled as from the register. */
function registerValue(name: string, m: Measured): MathsValue {
  const v: MathsValue = { name, value: String(m.value), unit: m.unit, source: m.source };
  v.ref = m.ref ? `${m.ref} (from the register; no check read it for this change)` : "from the register; no check read it for this change";
  return v;
}

const ITEM_WORD: Record<Status, string> = {
  BLOCK: "EXCEEDED",
  PASS: "WITHIN",
  NEEDS_DATA: "NOT CONFIRMED",
  NEEDS_MOC: "MOC REVIEW",
};

/** An item's own C2 line, read for the engine's decision on it. Anything not "→ OK" is never green. */
function itemTone(line: string): Status {
  if (/→ EXCEEDED$/.test(line)) return "BLOCK";
  if (/→ RELIEF CARRIES IT$/.test(line)) return "NEEDS_MOC"; // over design, the valve on record is sized for it
  if (/→ MOC REVIEW$/.test(line)) return "NEEDS_MOC"; // below design, but within the band: the review confirms the head
  if (/→ OK$/.test(line)) return "PASS";
  return "NEEDS_DATA";
}

/** Why an item is not confirmed, from its own C2 line: the relief valve's flow, a pressure that is not firm, or an estimate too close to the limit. */
type Doubt = "flow" | "firm" | "band";
function itemDoubt(line: string): Doubt {
  if (/→ cannot confirm the relief carries it$/.test(line)) return "flow";
  if (/ but p_max is not firm → /.test(line)) return "firm";
  return "band";
}

/** A relief valve's part in C5's line for the item it protects, when the line names it. */
function reliefDecision(line: string): { tone: Status; word: string } {
  if (/relief basis invalidated\.?$/.test(line)) return { tone: "BLOCK", word: "BASIS INVALID" };
  if (/relief valve undersized/.test(line)) return { tone: "BLOCK", word: "UNDERSIZED" };
  if (/set pressure must not exceed design pressure/.test(line)) return { tone: "BLOCK", word: "SET ABOVE DESIGN" };
  if (/→ OK\.?$/.test(line)) return { tone: "PASS", word: "COVERS IT" };
  return { tone: "NEEDS_DATA", word: "NO DATA" };
}

interface PathItem {
  tag: string;
  tone: MapTone;
  design?: number;
  unit?: string;
  relief?: MapNode;
  doubt?: Doubt;
}

/** The pump path for C2 (and C5 on the same pump): pump → discharge → items → relief valves. */
function pumpMap(a: Assessment, plant: Equipment[]): PlantMap | null {
  const c2 = a.checks.find((c) => c.checkId === "C2");
  const pump = plant.find((e) => e.tag === a.assetTag);
  if (!c2 || !pump || pump.kind !== "pump") return null;
  const downstream = pump.downstream ?? [];
  if (downstream.length === 0) return null;
  const c5 = a.checks.find((c) => c.checkId === "C5");
  const pMax = resultValue(a, c2, "shutoffDischargePressure");
  const est = c2.estimate ? " (estimate)" : "";

  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const items: PathItem[] = [];
  const isOther = (name: string) => downstream.some((t) => name.startsWith(`${t}.`));

  downstream.forEach((tag, row) => {
    const eq = plant.find((e) => e.tag === tag);
    const design = input(c2, `${tag}.designPressure`);
    const own = c2.arithmetic.find((l) => l.startsWith(`${tag} design pressure `));
    const node: MapNode = {
      tag,
      kind: eq?.kind ?? "unknown",
      column: 1,
      row,
      tone: "NEUTRAL",
      failing: false,
      lines: [],
      inputs: c2.maths.inputs.filter((v) => v.name.startsWith(`${tag}.`)),
      from: "C2",
    };
    if (!pMax) {
      node.lines.push("not compared");
    } else if (design && own) {
      const tone = itemTone(own);
      node.tone = tone;
      node.word = ITEM_WORD[tone];
      node.lines.push(`design ${f2(Number(design.value))} ${design.unit}`);
    } else {
      node.tone = "NEEDS_DATA";
      node.word = "NO DATA";
      node.lines.push(eq ? "no design pressure on record" : "not in the register");
    }
    node.failing = node.tone === "BLOCK";
    nodes.push(node);
    edges.push({ from: pump.tag, to: tag, kind: "flow", failing: node.failing });

    const psvTag = eq?.reliefBasis?.psvTag;
    const c5line = c5?.arithmetic.find((l) => l.startsWith(`${tag}:`));
    if (c5line && /no relief device on record/.test(c5line)) node.lines.push("no relief device on record");
    let relief: MapNode | undefined;
    if (psvTag) {
      const psv = plant.find((e) => e.tag === psvTag);
      const named = c5line !== undefined && c5line.includes(psvTag);
      const c5inputs = (c5?.maths.inputs ?? []).filter((v) => v.name.startsWith(`${psvTag}.`) || v.name.startsWith(`${tag}.reliefBasis`));
      const set = input(c5, `${psvTag}.setPressure`);
      const regSet = psv?.design["setPressure"];
      relief = {
        tag: psvTag,
        kind: psv?.kind ?? "unknown",
        column: 2,
        row,
        tone: "NEUTRAL",
        failing: false,
        lines: [],
        inputs: named && c5inputs.length > 0 ? c5inputs : regSet ? [registerValue(`${psvTag}.setPressure`, regSet)] : [],
        from: named && c5inputs.length > 0 ? "C5" : "register",
      };
      if (named) {
        const d = reliefDecision(c5line!);
        relief.tone = d.tone;
        relief.word = d.word;
        relief.failing = d.tone === "BLOCK";
      }
      if (set) relief.lines.push(`set ${f2(Number(set.value))} ${set.unit}`);
      else if (regSet) relief.lines.push(`set ${f2(regSet.value)} ${regSet.unit} (register)`);
      else relief.lines.push(psv ? "no set pressure on record" : "not in the register");
      nodes.push(relief);
      edges.push({ from: tag, to: psvTag, kind: "relief", failing: relief.failing });
    }
    items.push({
      tag,
      tone: node.tone,
      ...(design ? { design: Number(design.value), unit: design.unit } : {}),
      ...(relief ? { relief } : {}),
      ...(own && node.tone === "NEEDS_DATA" ? { doubt: itemDoubt(own) } : {}),
    });
  });

  const pumpLines: string[] = [];
  const dNew = input(c2, "impellerDiameter.new");
  if (dNew) pumpLines.push(`impeller ${dNew.value} ${dNew.unit}`);
  pumpLines.push(pMax ? `shutoff ${f2(pMax.value)} ${pMax.unit}${est}` : "shutoff pressure unknown");
  nodes.unshift({
    tag: pump.tag,
    kind: pump.kind,
    column: 0,
    row: 0,
    tone: c2.status,
    failing: c2.status === "BLOCK",
    word: c2.status,
    lines: pumpLines,
    inputs: [...c2.maths.inputs.filter((v) => !isOther(v.name)), ...c2.maths.results],
    from: "C2",
  });

  return {
    checkId: "C2",
    title: `Pressure path from ${pump.tag} at shutoff`,
    nodes,
    edges,
    line: pumpLine(pump.tag, c2, pMax, est, items),
  };
}

/** The sentence under the pump path: the source, its weakest link, and the relief valve when C5 refused it. */
function pumpLine(
  pump: string,
  c2: CheckLine,
  pMax: { value: number; unit: string } | undefined,
  est: string,
  items: PathItem[],
): string {
  // No shutoff pressure: the engine's own first line says what is missing.
  if (!pMax) return c2.arithmetic[0] ?? `${pump}: the shutoff pressure cannot be worked out with the data on record.`;
  const rank: Record<MapTone, number> = { BLOCK: 0, NEEDS_DATA: 1, NEEDS_MOC: 2, PASS: 3, NEUTRAL: 4 };
  const focus = [...items].sort((x, y) => rank[x.tone] - rank[y.tone] || (x.design ?? Infinity) - (y.design ?? Infinity))[0]!;
  const head = `${pump} at shutoff can reach ${f2(pMax.value)} ${pMax.unit}${est}`;
  let text: string;
  if (focus.design === undefined) text = `${head}; ${focus.tag} has no design pressure on record, so it cannot be confirmed.`;
  else {
    const why: Record<Doubt, string> = {
      flow: `, and ${focus.relief?.tag ?? "its relief valve"} is not confirmed to carry the flow with this change in`,
      firm: `, and ${focus.relief?.tag ?? "its relief valve"} covers that only once the shutoff pressure is confirmed`,
      band: ", too close to confirm on an estimate",
    };
    text = `${head}; ${focus.tag} is rated ${f2(focus.design)} ${focus.unit}${focus.doubt ? why[focus.doubt] : ""}.`;
  }
  const refused = items.find((i) => i.relief?.failing);
  if (refused?.relief) {
    const r = refused.relief;
    text +=
      r.word === "BASIS INVALID"
        ? ` ${r.tag}'s relief basis does not list a blocked outlet from ${pump}.`
        : ` ${r.tag} protecting ${refused.tag}: ${r.word!.toLowerCase()}.`;
  }
  return text;
}

/** A line closed in full of liquid (C6): the one line, its design pressure and the pressure it can reach. */
function closedInMap(a: Assessment, plant: Equipment[]): PlantMap | null {
  const c6 = a.checks.find((c) => c.checkId === "C6");
  if (!c6) return null;
  const tag = a.assetTag;
  const eq = plant.find((e) => e.tag === tag);
  const final = resultValue(a, c6, "finalPressure");
  const design = input(c6, `${tag}.designPressure`);
  const lines: string[] = [];
  if (design) lines.push(`design ${f2(Number(design.value))} ${design.unit}`);
  lines.push(final ? `closed in, warmed: ${f2(final.value)} ${final.unit}` : "closed-in pressure unknown");
  const word: Record<Status, string> = { BLOCK: "EXCEEDED", PASS: "WITHIN", NEEDS_DATA: "NO DATA", NEEDS_MOC: "MOC REVIEW" };
  const node: MapNode = {
    tag,
    kind: eq?.kind ?? "unknown",
    column: 0,
    row: 0,
    tone: c6.status,
    failing: c6.status === "BLOCK",
    word: word[c6.status],
    lines,
    inputs: [...c6.maths.inputs, ...c6.maths.results],
    from: "C6",
  };
  const line =
    final && design
      ? `${tag} closed in full of liquid and warmed can reach ${f2(final.value)} ${final.unit}; it is rated ${f2(Number(design.value))} ${design.unit}.`
      : (c6.arithmetic[0] ?? `${tag}: the closed-in pressure cannot be worked out with the data on record.`);
  return { checkId: "C6", title: `${tag} closed in full of liquid`, nodes: [node], edges: [], line };
}

/**
 * The map for an assessment, or null when the change puts no pressure path
 * under load that the trace can draw. The pump path wins when both apply.
 */
export function plantMap(a: Assessment, plant: Equipment[]): PlantMap | null {
  if (a.checks.some((c) => c.checkId === "INPUT")) return null;
  const map = pumpMap(a, plant) ?? closedInMap(a, plant);
  // The map draws this change alone; when the approved ones decide the verdict, the sentence says so.
  const joint = a.limits.find((l) => l.checkId === "B7");
  if (map && joint) map.line += ` Together with ${(a.together ?? []).join(" and ")}, already approved: ${f2(joint.value)} ${joint.unit}, over ${joint.name} ${f2(joint.limit)} ${joint.unit}.`;
  return map;
}

/** The map for a page; a fault in drawing it only hides the map, never the verdict. */
export function plantMapOrNull(a: Assessment, plant: Equipment[]): PlantMap | null {
  try {
    return plantMap(a, plant);
  } catch (err) {
    console.error(`plant map ${a.changeId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
