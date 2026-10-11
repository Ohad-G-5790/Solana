"use client";

import { BorshCoder, EventParser, type Idl } from "@anchor-lang/core";
import { PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import type { Greenroom } from "@/idl/greenroom";
import idl from "@/idl/greenroom.json";
import { bandPda, connection, programId, readProgram, stateName, type ShowAccount } from "./greenroom";
import { getWorld, type FeedMessage, type RunShow, type RunSummary } from "./run";
import { APP_REGION, DEMO_DAY_SEC, SALES_SEC } from "./config";
import { fans } from "./format";
import { totalEuro, type Scale } from "./money";
import { loadReplacements } from "./replacements";
import { knownTourShows, rememberTourShows } from "./tour-shows";
import { venueKeys } from "./venue-keys";

/**
 * Live mode: everything the dashboard shows comes from chain state and the
 * program's events, so a run executing anywhere (GitHub Actions, another
 * machine) is visible here as it happens. The bundled transcript only
 * supplies what never touches the chain (venue offers and declines).
 */

const enc = (s: string) => Buffer.from(s);
const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

export interface VenueInfo {
  name: string;
  city: string;
  venueId: string;
}

let venueCache: Map<string, VenueInfo> | null = null;

/** Venue names by VenueProfile address, from the published seed venues (no getProgramAccounts on a public RPC). */
async function venuesByProfile(): Promise<Map<string, VenueInfo>> {
  if (venueCache) return venueCache;
  const [keys, world] = await Promise.all([venueKeys(), getWorld()]);
  const byId = new Map(world.venues.map((v) => [v.id, v]));
  const map = new Map<string, VenueInfo>();
  for (const [profile, id] of keys.byProfile) {
    const v = byId.get(id);
    const info = { name: v?.name ?? id, city: v?.city ?? "?", venueId: id };
    map.set(profile, info);
    // events such as ShowAccepted name the venue's authority, not its profile
    const authority = keys.byId.get(id)?.authority;
    if (authority) map.set(authority, info);
  }
  if (map.size) venueCache = map; // an empty answer (failed load) is retried next time
  return map;
}

const tourCache = new Map<string, { at: number; value: RunSummary | null }>();
/** When this page last scanned each tour for its shows (the scan finds shows booked elsewhere). */
const scannedAt = new Map<string, number>();
const SCAN_MS = 120_000;
/** A tour's account (its region and window do not change) and its previous tour's open shows, per page view. */
const tourAccounts = new Map<string, Awaited<ReturnType<ReturnType<typeof readProgram>["account"]["tour"]["fetchNullable"]>>>();
const earlierShows = new Map<string, Awaited<ReturnType<ReturnType<typeof readProgram>["account"]["show"]["all"]>>>();
/** The show accounts the last read returned, so the dashboard need not read them twice. */
let lastAccounts: { at: number; byShow: Map<string, ShowAccount> } = { at: 0, byShow: new Map() };

/** Show accounts read by fetchLiveTour in the last 30 s, or null when some are missing or old. */
export function recentShowAccounts(shows: string[]): Map<string, ShowAccount | null> | null {
  if (Date.now() - lastAccounts.at > 30_000 || !shows.every((s) => lastAccounts.byShow.has(s))) return null;
  return new Map(shows.map((s) => [s, lastAccounts.byShow.get(s) ?? null]));
}

/** Latest tour of a band and its shows, straight from chain state (cached 30 s; getProgramAccounts is expensive on public RPCs). */
export async function fetchLiveTour(bandAuthority: string): Promise<RunSummary | null> {
  const cached = tourCache.get(bandAuthority);
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  const value = await fetchLiveTourUncached(bandAuthority);
  tourCache.set(bandAuthority, { at: Date.now(), value });
  return value;
}

async function fetchLiveTourUncached(bandAuthority: string): Promise<RunSummary | null> {
  const program = readProgram();
  const authority = new PublicKey(bandAuthority);
  const profile = bandPda(authority);
  const band = await program.account.bandProfile.fetchNullable(profile);
  if (!band || band.toursCreated === 0) return null;
  const tourId = band.toursCreated - 1;
  const tour = PublicKey.findProgramAddressSync([enc("tour"), profile.toBuffer(), u32le(tourId)], programId)[0];
  const tourKey = tour.toBase58();
  // known shows are one cheap read; a full scan (slow on public RPCs) only every two minutes, to find shows booked elsewhere
  const known = knownTourShows(tourKey);
  const scan = !known.length || Date.now() - (scannedAt.get(tourKey) ?? 0) > SCAN_MS;
  const readKnown = async () => {
    const accts = await program.account.show.fetchMultiple(known.map((k) => new PublicKey(k)));
    return accts.flatMap((a, i) => (a ? [{ publicKey: new PublicKey(known[i]), account: a as ShowAccount }] : []));
  };
  const [latest, tourAcct] = await Promise.all([
    scan ? program.account.show.all([{ memcmp: { offset: 8, bytes: tourKey } }]) : readKnown(),
    tourAccounts.has(tourKey) ? Promise.resolve(tourAccounts.get(tourKey) ?? null) : program.account.tour.fetchNullable(tour),
  ]);
  tourAccounts.set(tourKey, tourAcct);
  if (scan) {
    scannedAt.set(tourKey, Date.now());
    rememberTourShows(tourKey, latest.map((s) => s.publicKey.toBase58()));
  }
  // shows of the band's previous tour that still run (e.g. an unfinished booking that was
  // re-booked as a new tour) stay in view until they are decided
  let earlier: typeof latest = [];
  if (tourId > 0) {
    const prev = PublicKey.findProgramAddressSync([enc("tour"), profile.toBuffer(), u32le(tourId - 1)], programId)[0];
    if (scan || !earlierShows.has(prev.toBase58())) {
      try {
        const all = await program.account.show.all([{ memcmp: { offset: 8, bytes: prev.toBase58() } }]);
        earlierShows.set(
          prev.toBase58(),
          all.filter((s) => ["proposed", "onSale", "confirmed"].includes(stateName(s.account.state)))
        );
      } catch {
        /* the latest tour is enough */
      }
    }
    earlier = earlierShows.get(prev.toBase58()) ?? [];
  }
  const shows = [...earlier, ...latest];
  // only the latest tour's accounts were read just now (the previous tour's may be minutes old)
  lastAccounts = { at: Date.now(), byShow: new Map(latest.map((s) => [s.publicKey.toBase58(), s.account as ShowAccount])) };
  const venues = await venuesByProfile();
  const sorted = [...shows].sort((a, b) => Number(a.account.date) - Number(b.account.date));
  const firstDate = sorted.length ? Number(sorted[0].account.date) : 0;
  // replacements booked when the band reorganized the tour: on the date they stand in for
  const replacements = loadReplacements();
  const replacedBy = new Map(Object.entries(replacements).map(([show, r]) => [r.replaces, show]));
  let lastDay = -1;
  const runShows: RunShow[] = sorted.map((s) => {
    const mine = replacements[s.publicKey.toBase58()];
    // days from the demo clock; a show booked long after the rest (a replacement this browser did not
    // book) follows the tour's last day instead of landing hundreds of "days" later
    let day = Math.max(0, Math.round((Number(s.account.date) - firstDate) / DEMO_DAY_SEC));
    if (!mine && lastDay >= 0 && day - lastDay > 14) day = lastDay + 1;
    if (!mine) lastDay = Math.max(lastDay, day);
    const v = venues.get(s.account.venueProfile.toBase58());
    return {
      show: s.publicKey.toBase58(),
      city: v?.city ?? "?",
      venue: v?.venueId ?? s.account.venueProfile.toBase58().slice(0, 8),
      venueName: v?.name,
      ticketPriceLamports: Number(s.account.ticketPriceLamports),
      venueBps: s.account.venueBps,
      thresholdBps: s.account.thresholdBps,
      day: mine ? mine.day : day,
      replaces: mine?.replaces,
      replacedBy: replacedBy.get(s.publicKey.toBase58()),
      capacity: s.account.capacity,
      ticketsSold: s.account.ticketsSold,
      state: stateName(s.account.state),
      date: Number(s.account.date),
      thresholdDeadline: Number(s.account.thresholdDeadline),
      // dashboard bookings open sales SALES_SEC before the deadline: lets "behind pace" work
      salesOpenAt: tourAcct?.region === APP_REGION ? Number(s.account.thresholdDeadline) - SALES_SEC : undefined,
      payees: s.account.payees.map((p) => ({ label: p.label, bps: p.bps })),
    };
  });
  return {
    runId: `live-tour-${tourId}`,
    cluster: "live",
    band: { id: band.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: band.name, authority: bandAuthority, profile: profile.toBase58() },
    tour: tour.toBase58(),
    inApp: tourAcct?.region === APP_REGION,
    shows: runShows,
    stats: { ticketsSold: runShows.reduce((n, s) => n + s.ticketsSold, 0), live: 1 },
  };
}

// ---------- program events from recent transactions ----------

const parser = new EventParser(programId, new BorshCoder(idl as Idl));
const seen = new Map<string, FeedMessage[]>(); // signature -> decoded messages
let nextId = 1_000_000;

// Chain events speak in fans, and mark money as ⟦eur:…⟧ (full-scale euros) for the feed to write in the
// visitor's currency. What a lamport stands for depends on who priced the tour: the dashboard (text) or
// the agents (textTickets). Both texts are decoded once.
interface Units {
  count: (tickets: number) => string;
  bought: (tickets: number) => string;
  money: (lamports: number) => string;
}
const unitsFor = (scale: Scale): Units => ({
  count: (t) => `${fans(t)} fans`,
  bought: (t) => `${fans(t)} more fans bought tickets`,
  money: (l) => `⟦eur:${totalEuro(l, scale).toFixed(2)}⟧`,
});
const FANS = unitsFor("app");
const TICKETS = unitsFor("agents");
const n = (x: unknown) => Number(x);
const describe: Record<string, (d: Record<string, unknown>, venues: Map<string, VenueInfo>, u: Units) => string> = {
  BandRegistered: (d) => `${d.name} registered its band profile.`,
  VenueRegistered: (d) => `${d.name} (${d.city}) joined as a venue, capacity ${d.capacity}.`,
  TourCreated: (d) => `Tour "${d.name}" booked.`,
  ShowProposed: (d, v, u) => `${v.get(String(d.venueProfile))?.city ?? "A show"} booked: up to ${u.count(n(d.capacity))}, goes ahead at ${n(d.thresholdBps) / 100}%.`,
  ShowAccepted: (d, v) => `${v.get(String(d.venueAuthority))?.name ?? "The venue"} signed: ${v.get(String(d.venueAuthority))?.city ?? "the show"} is on sale.`,
  ShowRejected: () => `The venue said no; the show is off.`,
  TicketBought: (d, _v, u) => `${u.bought(n(d.quantity))} (${u.count(n(d.ticketsSold))} so far).`,
  ShowConfirmed: (d, _v, u) => `Target reached with ${u.count(n(d.ticketsSold))} of ${u.count(n(d.capacity))}: the show goes ahead.`,
  ShowCancelled: (d, _v, u) => `Sales closed at ${u.count(n(d.ticketsSold))}, ${u.count(n(d.ticketsRequired))} were needed: the show is cancelled and fans are refunded.`,
  TicketRefunded: (d, _v, u) => `${u.money(n(d.amountLamports))} went back to fans.`,
  ShowSettled: (d, _v, u) => `Paid out ${u.money(n(d.totalLamports))}: band ${u.money(n(d.bandLamports))}, venue ${u.money(n(d.venueLamports))}${n(d.payeeLamports) ? `, crew ${u.money(n(d.payeeLamports))}` : ""}.`,
  PayeeAdded: (d) => `Crew hired: ${d.label} for ${n(d.bps) / 100}% of the show.`,
};

const kindOf: Record<string, string> = {
  ShowProposed: "show.proposed",
  ShowAccepted: "show.accepted",
  ShowRejected: "show.rejected",
  TicketBought: "fan.bought",
  ShowConfirmed: "crank.confirmed",
  ShowCancelled: "crank.cancelled",
  TicketRefunded: "crank.refunded",
  ShowSettled: "crank.settled",
  PayeeAdded: "crew.hired",
};

/** Event fields come back in the IDL's snake_case; expose them as camelCase too. */
function camel(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const [k, v] of Object.entries(data)) out[k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  return out;
}

function decode(sig: string, tx: ParsedTransactionWithMeta | null, venues: Map<string, VenueInfo>): FeedMessage[] {
  if (!tx?.meta?.logMessages) return [];
  const out: FeedMessage[] = [];
  for (const ev of parser.parseLogs(tx.meta.logMessages)) {
    const data = camel(ev.data as Record<string, unknown>);
    const text = describe[ev.name]?.(data, venues, FANS) ?? `${ev.name}`;
    const textTickets = describe[ev.name]?.(data, venues, TICKETS) ?? `${ev.name}`;
    const show = typeof data.show === "object" && data.show ? String(data.show) : undefined;
    out.push({
      id: nextId++,
      at: (tx.blockTime ?? Math.floor(Date.now() / 1000)) * 1000,
      kind: kindOf[ev.name] ?? "note",
      from: ev.name.startsWith("Ticket") ? "fan" : ev.name.startsWith("Show") || ev.name === "PayeeAdded" ? "chain" : "chain",
      text,
      tx: sig,
      data: { ...data, show, textTickets },
    });
  }
  return out;
}

/** The most recent program events, newest last. Cached per signature so polling stays cheap. */
let lastEvents: { at: number; value: FeedMessage[] } | null = null;

export async function fetchChainEvents(limit = 25): Promise<FeedMessage[]> {
  if (lastEvents && Date.now() - lastEvents.at < 12_000) return lastEvents.value;
  const sigs = await connection.getSignaturesForAddress(programId, { limit: Math.min(limit, 25) }, "confirmed");
  // Newest first, at most 6 new transactions per poll, one request at a time
  // with a pause: public RPCs cap getTransaction calls per second, and a
  // transaction we could not fetch now is simply fetched on a later poll.
  const missing = sigs.filter((s) => !seen.has(s.signature) && !s.err).map((s) => s.signature).slice(0, 6);
  if (missing.length) {
    const venues = await venuesByProfile();
    for (const sig of missing) {
      try {
        const tx = await connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        seen.set(sig, decode(sig, tx, venues));
      } catch {
        break; // rate limited: try again next poll
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  const ordered = [...sigs].reverse();
  const out: FeedMessage[] = [];
  for (const s of ordered) for (const m of seen.get(s.signature) ?? []) out.push(m);
  lastEvents = { at: Date.now(), value: out };
  return out;
}

/**
 * Events for one band's shows only (every instruction on a show touches its
 * account): the band's own activity, not the whole network's. Same caching and
 * pacing as fetchChainEvents.
 */
const showSigs = new Map<string, { at: number; sigs: { signature: string; err: unknown }[] }>();

export async function fetchShowEvents(shows: string[]): Promise<FeedMessage[]> {
  const all = new Map<string, number>(); // signature -> slot order
  let reached = 0;
  for (const show of shows.slice(0, 20)) {
    let cached = showSigs.get(show);
    if (!cached || Date.now() - cached.at > 20_000) {
      try {
        const sigs = await connection.getSignaturesForAddress(new PublicKey(show), { limit: 40 }, "confirmed");
        cached = { at: Date.now(), sigs: sigs.map((s) => ({ signature: s.signature, err: s.err })) };
        showSigs.set(show, cached);
        reached++;
      } catch {
        if (!cached) continue; // busy RPC: this show's history comes on a later poll
      }
    } else reached++;
    cached.sigs.forEach((s, i) => !s.err && all.set(s.signature, Math.min(all.get(s.signature) ?? Infinity, i)));
  }
  // nothing reachable at all: say so instead of "nothing happened"
  if (shows.length && reached === 0) throw new Error("devnet is busy");
  const missing = [...all.keys()].filter((s) => !seen.has(s)).slice(0, 8);
  if (missing.length) {
    const venues = await venuesByProfile();
    for (const sig of missing) {
      try {
        const tx = await connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        seen.set(sig, decode(sig, tx, venues));
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  const out: FeedMessage[] = [];
  for (const sig of all.keys()) for (const m of seen.get(sig) ?? []) out.push(m);
  return out.sort((a, b) => a.at - b.at || a.id - b.id);
}

export type { Greenroom };
