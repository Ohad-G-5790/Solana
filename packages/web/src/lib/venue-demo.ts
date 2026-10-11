import { SAMPLE_REQUESTS, venueDecides, type BandRequest, type VenueDecision, type VenueRules } from "./agents";
import { FANS_PER_TICKET } from "./config";
import { getFeed, getRun, getWorld, type FeedMessage, type RunShow, type RunSummary, type WorldVenue } from "./run";

/**
 * The venue demo's data: the demo venue is the one that played the recorded
 * tour's night that matched its room best. Its devnet night comes from the
 * recording; the season's other requests are sample bands answered by the same
 * venue rules.
 */
export interface VenueDemo {
  run: RunSummary;
  venues: WorldVenue[];
  feed: FeedMessage[];
  /** The night signed and played on devnet. */
  show: RunShow;
  venue?: WorldVenue;
  name: string;
  rules: VenueRules;
  decisions: { r: BandRequest; d: VenueDecision }[];
}

export const COUNTRY_NAMES: Record<string, string> = {
  DE: "Germany",
  AT: "Austria",
  FR: "France",
  PL: "Poland",
  CZ: "Czechia",
  BE: "Belgium",
  NL: "Netherlands",
  CH: "Switzerland",
  SK: "Slovakia",
  HU: "Hungary",
  IT: "Italy",
  SI: "Slovenia",
  ES: "Spain",
  DK: "Denmark",
};

let cache: Promise<VenueDemo | null> | null = null;

export function loadVenueDemo(): Promise<VenueDemo | null> {
  cache ??= (async () => {
    const [run, world, feed] = await Promise.all([getRun(), getWorld(), getFeed(0, 1000).catch(() => [] as FeedMessage[])]);
    if (!run) return null;
    const venues = world.venues;
    // the played night whose room matched the crowd best: a venue that sold its room, not a hall left half empty
    const played = run.shows.filter((s) => s.state === "settled");
    const misfit = (s: RunShow) => {
      const c = venues.find((v) => v.id === s.venue)?.capacity;
      return c ? Math.abs(s.capacity * FANS_PER_TICKET - c) / c : 1;
    };
    const show = [...played].sort((a, b) => misfit(a) - misfit(b) || b.ticketsSold - a.ticketsSold)[0] ?? run.shows[0];
    if (!show) return null;
    const venue = venues.find((v) => v.id === show.venue);
    const rules: VenueRules = {
      city: show.city,
      capacity: venue?.capacity ?? 500,
      minPriceEuro: 20,
      sharePct: Math.round((show.venueBps ?? 3000) / 100),
      genres: venue?.genres ?? ["rock"],
    };
    return {
      run,
      venues,
      feed,
      show,
      venue,
      name: venue?.name ?? show.venueName ?? show.city,
      rules,
      decisions: SAMPLE_REQUESTS.map((r) => ({ r, d: venueDecides(rules, r) })),
    };
  })().catch(() => {
    cache = null;
    return null;
  });
  return cache;
}

/** The demo venue's agent name: what it is called, ending with the venue ("Booker_TanteJu"). */
export function agentSuffix(name: string): string {
  return `_${name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join("")}`;
}

export type NightKind = "offered" | "house" | "private" | "closed" | "free";
export interface Night {
  /** Local date, yyyy-mm-dd. */
  date: string;
  kind: NightKind;
  label?: string;
  /** Why this night went to this act: the agent's booking rule. */
  note?: string;
  fans?: number;
  venueEuro?: number;
}

/** A small deterministic generator, so the calendar is the same on every visit (and on the server). */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The venue's next weeks as its agent books them: the acts that earn the most
 * get the Friday and Saturday nights, smaller artists the nights in the week
 * (a stage for new names, without giving away a weekend), Mondays closed, and
 * some nights the venue keeps for its own club nights or private hire. Every
 * act here is one the agent said yes to; the order is the agent's, the gaps
 * are real life.
 */
export function venueSchedule(demo: Pick<VenueDemo, "name" | "decisions">, from: Date, weeks = 6): Night[] {
  const rand = rng(demo.name);
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const nights = new Map<string, Night>(days.map((d) => [iso(d), { date: iso(d), kind: d.getDay() === 1 ? "closed" : "free" }]));
  const offers = demo.decisions.filter((x) => x.d.offer).sort((a, b) => b.d.venueEuro - a.d.venueEuro);
  const shuffle = <T,>(xs: T[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const prime = shuffle(days.filter((d) => d.getDay() === 5 || d.getDay() === 6));
  const week = shuffle(days.filter((d) => [0, 2, 3, 4].includes(d.getDay())));
  // the venue's own nights first: a house club night and a private hire on some weekends
  for (const d of prime.splice(0, Math.max(1, Math.round(prime.length * 0.25)))) {
    nights.set(iso(d), { date: iso(d), kind: rand() < 0.6 ? "house" : "private", label: rand() < 0.6 ? "House club night" : "Private hire" });
  }
  const half = Math.ceil(offers.length / 2);
  offers.forEach((o, i) => {
    const big = i < half;
    const pool = big ? prime : week;
    const d = pool.shift() ?? (big ? week.shift() : prime.shift());
    if (!d) return;
    nights.set(iso(d), {
      date: iso(d),
      kind: "offered",
      label: o.r.band,
      fans: o.d.fans,
      venueEuro: o.d.venueEuro,
      note: big ? "a full weekend room: the most money for the night" : o.r.showsPlayed < 5 ? "a stage for a newer act, midweek" : "a smaller act, midweek",
    });
  });
  return [...nights.values()].sort((a, b) => a.date.localeCompare(b.date));
}
