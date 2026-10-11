"use client";

import type { AlternativeOption } from "@greenroom/agents/approvals";
import { toVenueOffer, venueOfferHeuristic } from "@greenroom/agents/offers";
import { planTour, scheduleRoute, type PlannedShow, type VenueOffer } from "@greenroom/agents/planner";
import { PLATFORM_FEE_BPS, PLATFORM_LABEL } from "@greenroom/agents/platform";
import type { City } from "@greenroom/world";
import { BN } from "@anchor-lang/core";
import { PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { bandPda, connection, vaultPda, walletProgram, type BandAccount, type WalletLike } from "./greenroom";
import type { FeedMessage, WorldCity, WorldVenue } from "./run";
import { APP_REGION, DEMO_DAY_SEC, FANS_PER_TICKET, LAMPORTS_PER_EURO, PLATFORM_WALLET, SALES_SEC } from "./config";

/** The platform fee this build books with: 10% to the configured wallet, or none. */
export const PLATFORM_FEE = PLATFORM_WALLET ? { wallet: new PublicKey(PLATFORM_WALLET), bps: PLATFORM_FEE_BPS, label: PLATFORM_LABEL } : null;
import { loadStory, saveStory } from "./story";
import { saveReplacement } from "./replacements";
import { rememberTourShows } from "./tour-shows";
import { venueKeys } from "./venue-keys";

/** How many people the band can bring: the one number the venues care about most. */
export const DRAWS = [100, 250, 500, 1000, 2000];
export const LENGTHS = [7, 10, 14, 21, 30];
export const PRICES = [10, 15, 20, 30, 50];
export const COUNTRIES = ["DE", "AT", "FR", "PL", "CZ"];
export { LAMPORTS_PER_EURO };
/** On devnet each show sells a sample of the room (1 on-chain ticket per 20 people), at least 12 and at most 40. */
export const SAMPLE = 1 / FANS_PER_TICKET;
export const MIN_TICKETS = 12;
export const MAX_TICKETS = 40;
/** Demo clock: sales run 40 minutes (the keeper visits every 10), the show is 30 minutes after the deadline. */
export const SALES_MINUTES = SALES_SEC / 60;
const SHOW_AFTER_DEADLINE_MIN = 30;

export interface TourAnswers {
  draw: number;
  priceEuro: number;
  startCity: string;
  days: number;
  /** Finish near the first city (a round trip home), not wherever the shortest path ends. */
  roundTrip?: boolean;
}

export interface TourPlan {
  answers: TourAnswers;
  offers: VenueOffer[];
  declined: number;
  /** Seed venues on-chain right now (0: the keeper has not registered them yet). */
  registered: number;
  plan: PlannedShow[];
  /** The agent's suggested order (venue ids), to compare a rearranged route with. */
  suggested: string[];
  /** The band's genre, for scoring the offers again when the route changes. */
  genre: string;
  /** The negotiation in the agents' words (offers, declines, the plan), for the agent feed. */
  story: FeedMessage[];
}

/** Why a plan came back empty, in the band's words. */
export function emptyPlanReason(p: TourPlan): string {
  if (p.registered === 0) return "The venues are not on devnet yet. The keeper registers them every 10 minutes; try again shortly.";
  if (p.offers.length === 0) return `No venue near your route takes a band that brings ${p.answers.draw.toLocaleString()} people. Try the next size up or down.`;
  return `${p.offers.length} venues said yes, but no route fits ${p.answers.days} days from ${p.answers.startCity}. Try a longer tour or another first city.`;
}

/**
 * Money at a full house and at the 50% target, in euros, for exactly what is
 * booked: each show's tickets on chain times the fans one ticket stands for.
 */
export function planMoney(p: TourPlan): { selloutEuro: number; targetEuro: number; bandPct: number; feePct: number } {
  // the platform fee comes out of the band's share, as the program's add_payee does
  const fee = PLATFORM_FEE?.bps ?? 0;
  let sellout = 0;
  let bandBps = 0;
  for (const s of p.plan) {
    sellout += s.capacity * FANS_PER_TICKET * p.answers.priceEuro * ((s.bandBps - fee) / 10_000);
    bandBps += s.bandBps - fee;
  }
  const n = Math.max(1, p.plan.length);
  return { selloutEuro: Math.round(sellout), targetEuro: Math.round(sellout / 2), bandPct: Math.round(bandBps / n / 100), feePct: fee / 100 };
}

/** Shows for a tour of `days` days: about two in three nights, with travel and rest days between. */
export const showsFor = (days: number) => Math.max(2, Math.min(15, Math.round((days * 2) / 3)));

/**
 * Ask every seed venue that is on-chain (the same rules its agent uses) and
 * plan the route with the band agent's planner. Nothing is sent anywhere.
 */
/** The seed venues in the tour countries whose profile is on chain (only they can sign a show): venue id -> profile. */
export async function registeredVenues(world: { venues: WorldVenue[] }): Promise<Map<string, string>> {
  const { byId } = await venueKeys();
  const candidates = world.venues.filter((v) => COUNTRIES.includes(v.country) && byId.has(v.id));
  const profiles = candidates.map((v) => new PublicKey(byId.get(v.id)!.profile));
  const out = new Map<string, string>();
  for (let i = 0; i < profiles.length; i += 100) {
    const infos = await connection.getMultipleAccountsInfo(profiles.slice(i, i + 100));
    infos.forEach((info, j) => info && out.set(candidates[i + j].id, profiles[i + j].toBase58()));
  }
  return out;
}

export async function planFromAnswers(a: TourAnswers, band: Pick<BandAccount, "genre" | "showsCompleted"> & { ticketsSoldTotal: number | { toString(): string } }, world: { venues: WorldVenue[]; cities: WorldCity[] }): Promise<TourPlan> {
  const { byId } = await venueKeys();
  const candidates = world.venues.filter((v) => COUNTRIES.includes(v.country) && byId.has(v.id));
  // only venues whose profile exists on-chain can sign a show
  const registered = new Set((await registeredVenues(world)).values());
  const req = {
    genre: band.genre,
    draw: a.draw,
    targetPriceLamports: a.priceEuro * LAMPORTS_PER_EURO,
    trackRecord: { showsCompleted: band.showsCompleted, ticketsSoldTotal: Number(band.ticketsSoldTotal) },
  };
  const offers: VenueOffer[] = [];
  let declined = 0;
  // the negotiation, as the agents would say it: kept with the tour for the agent feed
  const t0 = Date.now();
  const story: FeedMessage[] = [];
  const say = (kind: string, from: string, text: string) => story.push({ id: -1000 - story.length, at: t0 + story.length, kind, from, text });
  const names: Record<string, string> = { DE: "Germany", AT: "Austria", FR: "France", PL: "Poland", CZ: "Czechia" };
  say(
    "tour.request",
    "band:you",
    `Asked the venues in ${COUNTRIES.map((c) => names[c] ?? c).join(", ")} for up to ${showsFor(a.days)} shows in ${a.days} days: ${a.draw.toLocaleString()} people a night, €${a.priceEuro} a ticket, starting in ${a.startCity}${a.roundTrip === false ? "" : " and finishing near it"}.`
  );
  for (const v of candidates) {
    const profile = byId.get(v.id)!.profile;
    if (!registered.has(profile)) continue;
    const d = venueOfferHeuristic(v as never, req);
    if (d.offer) say("venue.offer", `venue:${v.id}`, `${d.reasoning} Offer: up to ${d.offeredCapacity.toLocaleString()} people, ${d.askBps / 100}% to the venue.`);
    else say("venue.decline", `venue:${v.id}`, d.reasoning);
    if (d.offer) offers.push(toVenueOffer(v as never, profile, d, a.days));
    else declined++;
  }
  const plan = planTour({
    band: { genre: band.genre as never, draw: a.draw, targetPriceLamports: req.targetPriceLamports, homeCity: a.startCity },
    offers,
    cities: world.cities as City[],
    wantedShows: showsFor(a.days),
    windowDays: a.days,
    startCity: a.startCity,
    roundTrip: a.roundTrip ?? true,
    ...SCHEDULE,
  }).map((p) => ({ ...p, capacity: Math.min(MAX_TICKETS, p.capacity) }));
  if (plan.length)
    say(
      "band.plan",
      "band:you",
      `${offers.length} venues said yes, ${declined} said no. I picked the best room per city and ordered them by road: ${plan.map((s) => s.city).join(" → ")}.`
    );
  return { answers: a, offers, declined, registered: registered.size, plan, suggested: plan.map((s) => s.venueId), genre: band.genre, story };
}

const SCHEDULE = { thresholdBps: 5000, capacityScale: SAMPLE, minCapacity: MIN_TICKETS };

/**
 * The band rearranged the route (moved or dropped stops): the same venues'
 * offers in the band's order, with days, rest days and drives worked out again.
 */
export function replan(p: TourPlan, venueIds: string[]): TourPlan {
  const byId = new Map(p.offers.map((o) => [o.venueId, o]));
  const route = venueIds.map((id) => byId.get(id)).filter((o): o is VenueOffer => !!o);
  const band = { genre: p.genre as never, draw: p.answers.draw, targetPriceLamports: p.answers.priceEuro * LAMPORTS_PER_EURO, homeCity: p.answers.startCity };
  const plan = scheduleRoute({ band, windowDays: p.answers.days, ...SCHEDULE }, route).map((s) => ({ ...s, capacity: Math.min(MAX_TICKETS, s.capacity) }));
  return { ...p, plan };
}

const enc = (s: string) => Buffer.from(s);
// DataView, not Buffer: the browser's Buffer polyfill has no 64-bit writers.
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return Buffer.from(b);
};
const i64 = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(n), true);
  return Buffer.from(b);
};

export interface BookedTour {
  /** An unfinished earlier tour could not be completed, so this is a new one. */
  restarted?: boolean;
  tour: string;
  tourId: number;
  shows: string[];
  signatures: string[];
}

/** A booking that stopped part-way: the tour exists with some of its shows; bookTour(…, resume) adds the rest. */
export class PartialBooking extends Error {
  constructor(
    message: string,
    readonly tourId: number,
    readonly tour: string,
    readonly signatures: string[]
  ) {
    super(message);
  }
}

/** Wallet and RPC errors, said plainly. */
export function bookingErrorText(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/reject|denied|cancel/i.test(m)) return "You cancelled in your wallet. Nothing new was booked.";
  if (/insufficient|0x1\b|debit an account/i.test(m)) return "Your wallet needs a little more devnet SOL (about 0.005 per show). Top it up and try again.";
  if (/429|rate|fetch|network|timed out|not confirmed/i.test(m)) return "Devnet is busy right now. Wait a minute and try again.";
  console.warn("booking failed:", m);
  return `The booking did not go through (your wallet said: "${m.slice(0, 120)}"). Nothing new was booked; try again.`;
}

/**
 * Open the tour and propose every show, signed by the band's wallet in one
 * approval. Venues' agents sign their shows when the keeper next runs.
 */
export async function bookTour(wallet: WalletLike, band: BandAccount, p: TourPlan, onStatus: (s: string) => void, resume?: { tourId: number }): Promise<BookedTour> {
  const program = walletProgram(wallet);
  const programId = program.programId;
  const bandProfile = bandPda(wallet.publicKey);
  const fresh = await program.account.bandProfile.fetch(bandProfile);
  const tourId = resume?.tourId ?? fresh.toursCreated;
  const tour = PublicKey.findProgramAddressSync([enc("tour"), bandProfile.toBuffer(), u32(tourId)], programId)[0];
  const now = Math.floor(Date.now() / 1000);
  const ixs: TransactionInstruction[] = [];
  // finishing an earlier attempt: skip the tour and the venues that already have their show
  const done = new Set<string>();
  const shows: string[] = [];
  const firstDay = p.plan[0]?.day ?? 0;
  // the clock the tour's deadlines count from: now, or the one the first attempt used
  let base = now + SALES_MINUTES * 60;
  // a half-finished tour whose sales would close within 15 minutes cannot be finished: venues
  // would refuse the late shows. Book the plan as a new tour instead.
  if (resume) {
    const existing = await program.account.show.all([{ memcmp: { offset: 8, bytes: tour.toBase58() } }]);
    const soonest = Math.min(...existing.map((e) => Number(e.account.thresholdDeadline)));
    const planned = new Set(p.plan.map((s) => s.venuePubkey));
    const fits = existing.every((e) => planned.has(e.account.venueProfile.toBase58()));
    // too late to finish, or the new plan is another route: book it as its own tour and say so
    if (existing.length && (soonest < now + 15 * 60 || !fits)) return { ...(await bookTour(wallet, band, p, onStatus)), restarted: true };
  }
  if (resume) {
    const existing = await program.account.show.all([{ memcmp: { offset: 8, bytes: tour.toBase58() } }]);
    for (const e of existing) {
      done.add(e.account.venueProfile.toBase58());
      shows.push(e.publicKey.toBase58());
      const stop = p.plan.find((s) => s.venuePubkey === e.account.venueProfile.toBase58());
      if (stop) base = Number(e.account.thresholdDeadline) - (stop.day - firstDay) * DEMO_DAY_SEC;
    }
  } else {
    ixs.push(
      await program.methods
        .createTour(tourId, `${band.name} tour ${tourId + 1}`.slice(0, 32), APP_REGION, new BN(now - 120), new BN(now + 8 * 3600))
        .accountsPartial({ bandAuthority: wallet.publicKey, bandProfile, tour, systemProgram: SystemProgram.programId })
        .instruction()
    );
  }
  for (const s of p.plan) {
    if (done.has(s.venuePubkey)) continue;
    // planned days ride on the demo clock, so "Day 6" on the preview is "Day 6" on the dashboard
    const deadline = base + (s.day - firstDay) * DEMO_DAY_SEC;
    const date = deadline + SHOW_AFTER_DEADLINE_MIN * 60;
    const venueProfile = new PublicKey(s.venuePubkey);
    const show = PublicKey.findProgramAddressSync([enc("show"), tour.toBuffer(), venueProfile.toBuffer(), i64(date)], programId)[0];
    shows.push(show.toBase58());
    ixs.push(
      await program.methods
        .proposeShow(new BN(date), new BN(s.ticketPriceLamports), s.capacity, s.thresholdBps, new BN(deadline), s.bandBps, s.venueBps)
        .accountsPartial({ bandAuthority: wallet.publicKey, bandProfile, tour, venueProfile, show, vault: vaultPda(show), systemProgram: SystemProgram.programId })
        .instruction()
    );
    // the platform fee: a payee on the show, paid only if the show is played
    if (PLATFORM_FEE)
      ixs.push(await program.methods.addPayee(PLATFORM_FEE.wallet, PLATFORM_FEE.bps, PLATFORM_FEE.label).accountsPartial({ bandAuthority: wallet.publicKey, show }).instruction());
  }

  if (!ixs.length) return { tour: tour.toBase58(), tourId, shows, signatures: [] };
  const signatures = await sendInOrder(wallet, ixs, onStatus, (e, i, sent) => {
    // once the tour exists, a failure leaves it with some shows: say so and offer to finish
    if (resume || i > 0) throw new PartialBooking(bookingErrorText(e), tourId, tour.toBase58(), sent);
    throw e;
  });
  rememberTourShows(tour.toBase58(), shows);
  saveStory(tour.toBase58(), [
    ...p.story,
    { id: -1, at: Date.now(), kind: "approval.decision", from: "you", text: `You approved the route and booked ${p.plan.length} shows: ${p.plan.map((s) => s.city).join(" → ")}.` },
  ]);
  return { tour: tour.toBase58(), tourId, shows, signatures };
}

/** Sign all at once, then send in order, each confirmed before the next (a later one may need what an earlier one created). */
async function sendInOrder(wallet: WalletLike, ixs: TransactionInstruction[], onStatus: (s: string) => void, onError: (e: unknown, i: number, sent: string[]) => never): Promise<string[]> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const txs = packInstructions(ixs, () => new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }));
  onStatus(`Approve ${txs.length} transaction${txs.length > 1 ? "s" : ""} in your wallet…`);
  const signed = await wallet.signAllTransactions(txs);
  const signatures: string[] = [];
  for (const [i, tx] of signed.entries()) {
    onStatus(`Sending ${i + 1} of ${signed.length}…`);
    try {
      const sig = await connection.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
      for (let t = 0; t < 60; t++) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = (await connection.getSignatureStatuses([sig])).value[0];
        if (st?.err) throw new Error(`Transaction ${i + 1} failed: ${JSON.stringify(st.err)}`);
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
        if (t === 59) throw new Error(`Transaction ${i + 1} was not confirmed in 90 s; check the explorer for ${sig}`);
      }
      signatures.push(sig);
    } catch (e) {
      onError(e, i, signatures);
    }
  }
  return signatures;
}

/** A replacement the band picked: the show it books, and the cancelled date (and show) it stands in for. */
export interface ReplacementPick {
  option: AlternativeOption;
  day: number;
  replaces: string;
}

/**
 * Reorganizing a tour: book the replacements into the band's latest tour, on
 * the same terms as the wizard's shows (the venue's agent signs them, fans buy
 * for SALES_MINUTES, the 10% fee rides along). On devnet a cancelled date is
 * already over, so a replacement sells from now; the dashboard shows it on the
 * date it replaces (saveReplacement).
 */
export async function bookReplacements(wallet: WalletLike, picks: ReplacementPick[], onStatus: (s: string) => void): Promise<{ shows: string[]; signatures: string[] }> {
  if (!picks.length) return { shows: [], signatures: [] };
  const program = walletProgram(wallet);
  const programId = program.programId;
  const bandProfile = bandPda(wallet.publicKey);
  const band = await program.account.bandProfile.fetch(bandProfile);
  if (band.toursCreated === 0) throw new Error("There is no tour to reorganize yet.");
  const tour = PublicKey.findProgramAddressSync([enc("tour"), bandProfile.toBuffer(), u32(band.toursCreated - 1)], programId)[0];
  const tourAcct = await program.account.tour.fetch(tour);
  const now = Math.floor(Date.now() / 1000);
  const ixs: TransactionInstruction[] = [];
  const shows: string[] = [];
  for (const [i, pick] of picks.entries()) {
    const o = pick.option;
    const deadline = now + SALES_MINUTES * 60 + i * DEMO_DAY_SEC;
    const date = deadline + SHOW_AFTER_DEADLINE_MIN * 60;
    if (date > Number(tourAcct.endsAt))
      throw new Error("This tour's booking window has closed (a demo tour stays open for 8 hours after booking). Plan a new tour with these cities instead.");
    const venueProfile = new PublicKey(o.venuePubkey);
    const show = PublicKey.findProgramAddressSync([enc("show"), tour.toBuffer(), venueProfile.toBuffer(), i64(date)], programId)[0];
    shows.push(show.toBase58());
    ixs.push(
      await program.methods
        .proposeShow(new BN(date), new BN(o.ticketPriceLamports), Math.min(MAX_TICKETS, o.capacity), o.thresholdBps, new BN(deadline), o.bandBps, o.venueBps)
        .accountsPartial({ bandAuthority: wallet.publicKey, bandProfile, tour, venueProfile, show, vault: vaultPda(show), systemProgram: SystemProgram.programId })
        .instruction()
    );
    if (PLATFORM_FEE)
      ixs.push(await program.methods.addPayee(PLATFORM_FEE.wallet, PLATFORM_FEE.bps, PLATFORM_FEE.label).accountsPartial({ bandAuthority: wallet.publicKey, show }).instruction());
  }
  const signatures = await sendInOrder(wallet, ixs, onStatus, (e) => {
    throw new Error(bookingErrorText(e));
  });
  for (const [i, pick] of picks.entries()) saveReplacement(shows[i], { day: pick.day, replaces: pick.replaces });
  rememberTourShows(tour.toBase58(), shows);
  saveStory(tour.toBase58(), [
    ...loadStory(tour.toBase58()),
    {
      id: -2000 - Date.now() % 1000,
      at: Date.now(),
      kind: "approval.decision",
      from: "you",
      text: `You reorganized the tour: ${picks.map((p) => `${p.option.city} (${p.option.venueName}) for day ${p.day}`).join(", ")}.`,
    },
  ]);
  return { shows, signatures };
}

/**
 * Pack instructions into as few transactions as fit, in order. A transaction
 * may be at most 1232 bytes; wallets such as Phantom add a priority-fee
 * instruction or two before signing, so each one is kept under `limit`.
 * (Serializing an oversized transaction throws rather than returning its
 * size, so "too large" is caught, not measured.)
 */
export function packInstructions(ixs: TransactionInstruction[], fresh: () => Transaction, limit = 1050): Transaction[] {
  const size = (tx: Transaction): number => {
    try {
      return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length;
    } catch {
      return Infinity;
    }
  };
  const txs: Transaction[] = [];
  let cur = fresh();
  for (const ix of ixs) {
    const trial = fresh().add(...cur.instructions, ix);
    if (cur.instructions.length && size(trial) > limit) {
      txs.push(cur);
      cur = fresh().add(ix);
    } else cur = trial;
    if (size(cur) > 1232) throw new Error("One step of the booking is too large for a single transaction.");
  }
  txs.push(cur);
  return txs;
}
