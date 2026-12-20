/**
 * The shared visual language of every Margin surface: the issue panel, the
 * context panel, the plant explorer and the register page. One place for the
 * status lozenges and their words, the help a first-time reader needs for the
 * numbers, and how a failure is said to a person. Pure, no Forge imports, so
 * it is unit tested.
 *
 * The lozenge colours match the context panel's collapsed glance, which the
 * backend draws (glanceStatus in backend/resolvers.ts): the same four codes,
 * the same appearances, the same "may be approved" / "approval refused".
 */

export type Status = "PASS" | "BLOCK" | "NEEDS_MOC" | "NEEDS_DATA";

/** Worst first, the order the engine ranks them in. */
export const STATUS_ORDER: readonly Status[] = ["BLOCK", "NEEDS_DATA", "NEEDS_MOC", "PASS"];

export interface StatusLook {
  /** UI Kit Lozenge appearance. */
  appearance: "removed" | "moved" | "inprogress" | "success";
  /** Bold for the two statuses that refuse approval. */
  isBold: boolean;
  /** Lozenge text: the engine's code, as the glance shows it. */
  label: Status;
  /** One line in plain words, the same words the verdict headline uses. */
  meaning: string;
}

export const STATUS: Record<Status, StatusLook> = {
  BLOCK: { appearance: "removed", isBold: true, label: "BLOCK", meaning: "breaks a design limit or rule" },
  NEEDS_DATA: { appearance: "moved", isBold: true, label: "NEEDS_DATA", meaning: "cannot be confirmed with the data on record" },
  NEEDS_MOC: { appearance: "inprogress", isBold: false, label: "NEEDS_MOC", meaning: "not a replacement in kind; MOC review required" },
  PASS: { appearance: "success", isBold: false, label: "PASS", meaning: "within the limits checked" },
};

/** Where a "show the maths" input came from (the engine's DataSource). */
export type Source = "VENDOR" | "DATASHEET" | "ESTIMATE" | "USER" | "CONSTANT";

/**
 * The source lozenge beside each input in "show the maths". Only a value a
 * person typed says "entered"; a fixed value of the method (g) says
 * "constant". An input with no source (C4's evaluation time) has no lozenge.
 */
export const SOURCE_LOOK: Record<Source, { appearance: "success" | "default" | "moved" | "new"; text: string }> = {
  VENDOR: { appearance: "success", text: "vendor" },
  DATASHEET: { appearance: "default", text: "datasheet" },
  ESTIMATE: { appearance: "moved", text: "estimate" },
  USER: { appearance: "new", text: "entered" },
  CONSTANT: { appearance: "default", text: "constant" },
};

/** Whether approval goes ahead, in the words the glance and the explorer use. */
export const approvalText = (allowed: boolean) => (allowed ? "may be approved" : "approval refused");

/** How many of each status, worst first, for a summary row of lozenges. */
export function tally(statuses: (Status | null | undefined)[]): { status: Status; count: number }[] {
  return STATUS_ORDER.map((status) => ({ status, count: statuses.filter((s) => s === status).length }));
}

/** "2026-12-04 09:30 UTC" from an ISO time, or a plain phrase when there is none. */
export const utc = (iso?: string | null) =>
  typeof iso === "string" && iso.length >= 16 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "at an unknown time";

export interface HelpLine {
  term: string;
  text: string;
}

const BARG: HelpLine = {
  term: "barg",
  text: "Pressure above the atmosphere around the plant (bar gauge). 0 barg is open air; 10 barg is 10 bar more than that.",
};
const SHUTOFF: HelpLine = {
  term: "Pump shutoff pressure",
  text: "The most a pump can push: the pressure it reaches with its outlet closed and nothing flowing. Everything downstream must be able to hold it.",
};
const DESIGN: HelpLine = {
  term: "Design pressure",
  text: "The most the equipment is built and certified to hold. Whatever a pump can push into it must stay below this.",
};
const IMPELLER: HelpLine = {
  term: "Why a bigger impeller or a faster pump matters",
  text: "The impeller is the pump's spinning wheel. Its head grows with the square of its diameter and of its speed: for example, 240 mm to 260 mm adds about 17%.",
};

/**
 * The help for the numbers a verdict shows, only the lines it needs: barg for
 * any pressure, and the pump lines when C2 (shutoff against design pressure)
 * made the comparison. Empty when the verdict has no numbers to explain.
 */
export function helpFor(limits: { checkId: string; name: string; unit: string }[]): HelpLine[] {
  const lines: HelpLine[] = [];
  if (limits.some((l) => l.unit === "barg")) lines.push(BARG);
  if (limits.some((l) => l.checkId === "C2")) lines.push(SHUTOFF);
  if (limits.some((l) => /design pressure/i.test(l.name))) lines.push(DESIGN);
  if (limits.some((l) => l.checkId === "C2")) lines.push(IMPELLER);
  return lines;
}

const MAX_ERROR = 240;

/**
 * A failure as a person should read it: the message only, never a stack, a
 * raw object or an "Error:" prefix, and never so long it fills the panel.
 */
export function plainError(e: unknown): string {
  let text = "";
  if (e instanceof Error) text = e.message;
  else if (typeof e === "string") text = e;
  else if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") text = (e as { message: string }).message;
  const first = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "" && !/^at\s/.test(l));
  const clean = (first ?? "").replace(/^(?:[A-Za-z]*Error:\s*)+/, "").trim();
  if (!clean || clean === "[object Object]") return "No reason was given.";
  return clean.length > MAX_ERROR ? `${clean.slice(0, MAX_ERROR - 3).trimEnd()}...` : clean;
}

/**
 * The daily clock's flag as the panel says it: a plain sentence first (approved until when, how
 * long overdue, when the clock flagged it), then the clock's own line as the record. The day count
 * is read from the clock's line, never recomputed here; the advice stays in the verdict's Next line.
 */
export function clockNotice(
  clock: { at: string; line: string; stillOverdue: boolean },
  expiry: string | undefined,
): { title: string; text: string; record: string } {
  const flagged = `The daily check flagged it on ${utc(clock.at)}.`;
  const record = `Clock record: ${clock.line}`;
  if (!clock.stillOverdue) {
    return {
      title: "Flagged overdue by the daily check",
      text: `${flagged} It checks as within its approved period now${expiry ? ` (until ${expiry})` : ""}, so the next daily run clears the flag.`,
      record,
    };
  }
  const days = /(\d+) days? overdue/.exec(clock.line)?.[1];
  const late = days ? `, now ${days} ${days === "1" ? "day" : "days"} overdue` : "";
  return {
    title: "Past its approved end",
    text: `${expiry ? `Approved until ${expiry}${late}.` : "Past the end it was approved for."} ${flagged}`,
    record,
  };
}
