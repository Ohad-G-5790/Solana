import type { ShowView } from "./health";
import type { FeedMessage, RunShow } from "./run";

/** How long the replay of a recorded tour takes, in seconds. */
export const REPLAY_SECONDS = 60;

/**
 * The recording took about six minutes, most of it waiting for the next step. A pause longer than this (in
 * recorded milliseconds) is cut to it before the whole run is scaled to REPLAY_SECONDS, so the busy stretches
 * keep their order and pace and the waiting disappears.
 */
const GAP_CAP_MS = 6_000;
/** The last part of the replay rests on the finished tour (a share of the whole). */
const TAIL = 0.04;

export interface ReplayTimeline {
  /** The recorded time (ms) that is on screen at progress p, from 0 to 1. */
  at(p: number): number;
}

export function replayTimeline(events: { at: number }[]): ReplayTimeline | null {
  const times = [...new Set(events.map((e) => e.at).filter((t) => t > 0))].sort((a, b) => a - b);
  if (times.length < 2) return null;
  const knots: { c: number; r: number }[] = [{ c: 0, r: times[0] }];
  let c = 0;
  for (let i = 1; i < times.length; i++) {
    c += Math.min(times[i] - times[i - 1], GAP_CAP_MS);
    knots.push({ c, r: times[i] });
  }
  return {
    at(p) {
      const target = Math.min(1, Math.max(0, p) / (1 - TAIL)) * c;
      let lo = 0;
      let hi = knots.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (knots[mid].c <= target) lo = mid;
        else hi = mid;
      }
      const a = knots[lo];
      const b = knots[hi];
      return b.c === a.c ? b.r : a.r + ((target - a.c) / (b.c - a.c)) * (b.r - a.r);
    },
  };
}

/** Can this recording be replayed? It needs the shows' own events, with the address of each show. */
export function canReplay(events: FeedMessage[] | null): boolean {
  return !!events && events.some((e) => e.kind === "show.proposed" && (e.data as { show?: string } | undefined)?.show);
}

/**
 * The tour's shows as they stood at recorded time r: not there before they are proposed, then waiting for the
 * venue, on sale, confirmed or cancelled, and settled, with the tickets sold so far.
 */
export function replayShows(shows: RunShow[], events: FeedMessage[], r: number): RunShow[] {
  type Marks = { proposed?: number; accepted?: number; rejected?: number; confirmed?: number; cancelled?: number; settled?: number };
  const marks = new Map<string, Marks>();
  const sales = new Map<string, { at: number; n: number }[]>();
  const KIND: Record<string, keyof Marks> = {
    "show.proposed": "proposed",
    "show.accepted": "accepted",
    "show.rejected": "rejected",
    "crank.confirmed": "confirmed",
    "crank.cancelled": "cancelled",
    "crank.settled": "settled",
  };
  for (const e of events) {
    const d = (e.data ?? {}) as { show?: string; ticketsSold?: number };
    if (!d.show) continue;
    const k = KIND[e.kind];
    if (k) {
      const m = marks.get(d.show) ?? {};
      m[k] ??= e.at;
      marks.set(d.show, m);
    } else if (e.kind === "fan.bought" && typeof d.ticketsSold === "number") {
      const list = sales.get(d.show) ?? [];
      list.push({ at: e.at, n: d.ticketsSold });
      sales.set(d.show, list);
    }
  }
  const done = (t?: number) => t !== undefined && t <= r;
  return shows
    .filter((s) => done(marks.get(s.show)?.proposed))
    .map((s) => {
      const m = marks.get(s.show) ?? {};
      const state = done(m.settled) ? "settled" : done(m.cancelled) ? "cancelled" : done(m.confirmed) ? "confirmed" : done(m.rejected) ? "rejected" : done(m.accepted) ? "onSale" : "proposed";
      const ticketsSold = (sales.get(s.show) ?? []).filter((x) => x.at <= r).reduce((n, x) => Math.max(n, x.n), 0);
      return { ...s, state, ticketsSold };
    });
}

/** Ticket money in the show's escrow while it sells or waits for its date; a refunded or paid-out show holds nothing. */
export function heldLamports(v: ShowView): number {
  return v.state === "onSale" || v.state === "confirmed" ? v.sold * v.priceLamports : 0;
}
