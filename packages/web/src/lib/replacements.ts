/**
 * Replacement shows booked when a band reorganized its tour. On devnet a
 * cancelled date is already over when its replacement is booked, so the chain
 * dates the replacement later; the band's browser remembers which date it
 * stands in for, and the dashboard shows it there (lib/chain-live.ts).
 */
export interface Replacement {
  /** The tour day it takes over. */
  day: number;
  /** The cancelled show it replaces. */
  replaces: string;
}

const KEY = "greenroom.replacements";

export function loadReplacements(): Record<string, Replacement> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, Replacement>;
  } catch {
    return {};
  }
}

export function saveReplacement(show: string, r: Replacement): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...loadReplacements(), [show]: r }));
  } catch {
    /* storage blocked: the replacement shows on its own date */
  }
}
