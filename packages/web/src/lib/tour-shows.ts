/**
 * The show addresses of a tour, remembered in this browser: reading known
 * accounts is one cheap call, while finding a tour's shows takes a program
 * scan the public RPC answers slowly. The booking stores what it booked; a
 * full scan now and then finds shows booked elsewhere.
 */
const key = (tour: string) => `greenroom.tour-shows.${tour}`;

export function knownTourShows(tour: string): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(key(tour)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rememberTourShows(tour: string, shows: string[]): void {
  try {
    window.localStorage.setItem(key(tour), JSON.stringify([...new Set([...knownTourShows(tour), ...shows])]));
  } catch {
    /* storage blocked: every read scans */
  }
}
