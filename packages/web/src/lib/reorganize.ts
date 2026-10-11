import { findAlternatives } from "@greenroom/agents/alternatives";
import type { AlternativeOption } from "@greenroom/agents/approvals";
import { toVenueOffer, venueOfferHeuristic } from "@greenroom/agents/offers";
import type { VenueOffer } from "@greenroom/agents/planner";
import { FANS_PER_TICKET } from "./config";
import type { RunShow, WorldVenue } from "./run";

/**
 * Reorganizing a tour after cancelled dates: which dates were lost, and for
 * each the band's ways to keep it (the agents' own rules, lib alternatives):
 * the same night in a smaller room, or a city nearby on the route, else close
 * the gap. Pure: the page books what the band picks.
 */

/** A tour date nothing is left on: every show booked for that day was cancelled. */
export interface LostDate {
  day: number;
  city: string;
  venueId: string;
  venueName?: string;
  /** The show first booked that day (its address). */
  show: string;
  /** Tickets on chain and sold, of the first show booked that day. */
  capacity: number;
  ticketsSold: number;
  thresholdBps: number;
  /** Venues already tried that day (the first booking and any replacement): not offered again. */
  tried: string[];
  /** Shows booked for that day so far (more than one: a smaller night was tried already). */
  attempts: number;
  /** The venue said no (rather than the show missing its target): its room is not offered again. */
  declined: boolean;
}

const LIVE = new Set(["settled", "confirmed", "onSale", "proposed"]);

export function lostDates(shows: RunShow[]): LostDate[] {
  const byDay = new Map<number, RunShow[]>();
  for (const s of shows) byDay.set(s.day, [...(byDay.get(s.day) ?? []), s]);
  const lost: LostDate[] = [];
  for (const [day, list] of byDay) {
    if (list.some((s) => LIVE.has(s.state)) || !list.some((s) => s.state === "cancelled" || s.state === "rejected")) continue;
    const first = list.find((s) => !s.replaces) ?? list[0];
    lost.push({
      day,
      city: first.city,
      venueId: first.venue,
      venueName: first.venueName,
      show: first.show,
      capacity: first.capacity,
      ticketsSold: first.ticketsSold,
      thresholdBps: first.thresholdBps ?? 5000,
      tried: [...new Set(list.map((s) => s.venue))],
      attempts: list.length,
      declined: first.state === "rejected",
    });
  }
  return lost.sort((a, b) => a.day - b.day);
}

/** The shows still on the tour: played, going ahead, on sale or waiting for the venue. */
export function liveShows(shows: RunShow[]): RunShow[] {
  return shows.filter((s) => LIVE.has(s.state)).sort((a, b) => a.day - b.day);
}

export interface ReorgBand {
  genre: string;
  draw: number;
  showsCompleted: number;
  ticketsSoldTotal: number;
  homeCity?: string;
}

export interface ReorgInput {
  shows: RunShow[];
  venues: WorldVenue[];
  /** Venue id -> on-chain profile, for venues that can sign a show now; without it (a preview) every venue may answer. */
  profiles?: Map<string, string>;
  band: ReorgBand;
  /** The tour's ticket price on chain (lamports per ticket). */
  priceLamports: number;
  /** Tour countries the agents ask in. */
  countries: string[];
  minTickets: number;
  maxTickets: number;
}

export interface DateOptions {
  date: LostDate;
  options: AlternativeOption[];
}

/** For each lost date, up to three ways to keep it, best first (the agents' ranking). */
export function reorganize(input: ReorgInput): DateOptions[] {
  const lost = lostDates(input.shows);
  if (!lost.length) return [];
  const live = liveShows(input.shows);
  const windowDays = Math.max(...input.shows.map((s) => s.day)) + 3;
  const byId = new Map(input.venues.map((v) => [v.id, v]));
  const req = {
    genre: input.band.genre,
    draw: input.band.draw,
    targetPriceLamports: input.priceLamports,
    trackRecord: { showsCompleted: input.band.showsCompleted, ticketsSoldTotal: input.band.ticketsSoldTotal },
  };
  // every venue the agents would ask, and its answer; the lost dates' own venues always, for "a smaller night"
  const lostVenues = new Set(lost.map((l) => l.venueId));
  const offers: VenueOffer[] = [];
  for (const v of input.venues) {
    if (!input.countries.includes(v.country) && !lostVenues.has(v.id)) continue;
    const profile = input.profiles ? input.profiles.get(v.id) : v.id;
    if (!profile) continue;
    const d = venueOfferHeuristic(v as never, req);
    if (d.offer || lostVenues.has(v.id)) offers.push(toVenueOffer(v as never, profile, d, windowDays));
  }
  const route = live
    .map((s) => {
      const v = byId.get(s.venue);
      return v ? { venueId: s.venue, city: s.city, day: s.day, lat: v.lat, lng: v.lng } : null;
    })
    .filter((s): s is NonNullable<typeof s> => !!s);
  return lost.map((date) => {
    const options = findAlternatives({
      band: { genre: input.band.genre as never, draw: input.band.draw, targetPriceLamports: input.priceLamports, homeCity: input.band.homeCity ?? "" },
      cancelled: { venueId: date.venueId, city: date.city, day: date.day, capacity: date.capacity, ticketsSold: date.ticketsSold, thresholdBps: date.thresholdBps },
      offers,
      route,
      windowDays,
      capacityScale: 1 / FANS_PER_TICKET,
      minCapacity: input.minTickets,
      limit: 6,
    })
      // a room already tried that day sold too few: offer other rooms (a smaller night at the same
      // venue only if nothing smaller was tried yet and the venue did not say no)
      .filter((o) => !(date.tried.includes(o.venueId) && (o.kind !== "downsize" || date.attempts > 1 || date.declined)))
      .map((o) => {
        const capacity = Math.min(input.maxTickets, o.capacity);
        return { ...o, capacity, required: Math.ceil((capacity * o.thresholdBps) / 10_000) };
      })
      .slice(0, 3);
    return { date, options };
  });
}
