/**
 * Whether a verdict should animate: only the first time this browser session shows it.
 * `key` is the change's hash plus its status, so a JIRA_ISSUE_CHANGED reload with the same
 * verdict renders final at once, and a new change or a new status plays once. Under
 * prefers-reduced-motion it never plays. Re-check replays it explicitly (Panel remounts the sheet).
 */
import { useEffect, useState } from "react";

const STORE = "margin.motion.seen";
const KEEP = 50;

const reduced = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function seen(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const decide = (key: string | null) => key !== null && !reduced() && !seen().includes(key);

export function useVerdictMotion(key: string | null): boolean {
  const [state, setState] = useState(() => ({ key, play: decide(key) }));
  const current = state.key === key ? state : { key, play: decide(key) };
  if (current !== state) setState(current);
  useEffect(() => {
    if (key === null) return;
    const s = seen();
    if (!s.includes(key)) {
      try {
        sessionStorage.setItem(STORE, JSON.stringify([...s, key].slice(-KEEP)));
      } catch {
        // Storage refused (private mode): the verdict may animate again next time; nothing else changes.
      }
    }
  }, [key]);
  return current.play;
}
