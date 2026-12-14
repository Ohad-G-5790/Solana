/**
 * The tour simulation's plan and state: no chain, no DOM. `tour-sim-run.ts` runs the plan on devnet and
 * reports SimEvents; `reduce` turns them into what the page draws. A recorded run is the same events with
 * their times, so it replays through the same code.
 */
import { drive, formatMinutes } from "@greenroom/world/geo";
import { ALL_CITIES, tourById, type City, type Tour, type TourId } from "./sim-tours";

export type { City } from "./sim-tours";
export const SIM_FEE = 100; // 0.0001 USDC, against 0.01 USDC in the real program
export const SIM_CAPACITY = 150;
export const SIM_FANS = 15; // wallets; each buys up to ten tickets a show, one per friend it brings
export const MAX_PER_FAN = 10;
export const CHOICE_MS = 15_000;
export const FIRST_SHOW_IN_DAYS = 130; // the real booking rule: at least three months ahead
export const SIM_BAND = { name: "The Soundcheck Foxes", genre: "Indie" };

export type StopState = "planned" | "selling" | "confirmed" | "missed" | "refunded" | "doors" | "paid" | "unplayed";
export interface SimStop extends City {
  id: string;
  /** YYYYMMDD */
  date: number;
  capacity: number;
  /** Tickets the show must sell, 50-60% of capacity. */
  target: number;
  sold: number;
  scanned: number;
  state: StopState;
  /** The cancelled stop this show replaces. */
  replaces?: string;
  /** For a cancelled stop: the option the band took, a city or "rest". */
  solvedBy?: string;
  show?: string;
  payout?: { band: number; venue: number; greenroom: number };
}

export interface RerouteOption {
  id: string;
  kind: "city" | "rest";
  city?: City;
  title: string;
  /** Fans on the waiting list: what the show will sell. */
  fans: number;
  target: number;
  /** Van minutes in and out, and how much longer than driving straight on. */
  minutes: number[];
  extra: number;
  recommended?: boolean;
}

export type ActId = "fund" | "book" | "sell" | "deadline" | "reroute" | "tour" | "return" | "done";
export const ACTS: { id: ActId; title: string; short: string }[] = [
  { id: "fund", title: "Packing the van", short: "Fund" },
  { id: "book", title: "Booking the tour", short: "Book" },
  { id: "sell", title: "Tickets are on sale", short: "Sell" },
  { id: "deadline", title: "Sales deadline: who makes it?", short: "Deadline" },
  { id: "reroute", title: "Rerouting the tour", short: "Reroute" },
  { id: "tour", title: "On the road", short: "Tour" },
  { id: "return", title: "Sending the rest home", short: "Return" },
  { id: "done", title: "That's a wrap", short: "Done" },
];

/**
 * Amounts in millionths of a USDC, SOL in lamports. `rent` is what the `accounts` that stay on Solana hold.
 */
export interface SimMoney {
  budget: number; inEscrow: number; refunded: number; band: number; venues: number; greenroom: number; returned: number;
  solLent: number; solBack: number; accounts: number; rent: number;
}
/** One confirmed transaction: what the receipts and the downloadable log show. */
export interface SimTx {
  label: string; signature: string; slot: number;
  /** Signatures on it; the network takes 5,000 lamports for each. */
  signers: number;
  /** What it calls, each with how often: ["buy_ticket", 4]. */
  instructions: [name: string, count: number][];
  act?: ActId;
  /** Lamports a wallet added on top of that to go first. */
  priority?: number;
  /** Milliseconds after the start of the run. */
  at: number;
}
export const NETWORK_FEE = 5_000;
export interface Choice { stop: string; options: RerouteOption[]; ms: number; chosen?: string; index: number; of: number }
/** The wallets and accounts worth looking up afterwards. */
export interface SimCast { band: string; venues: number; fans: number; tour: string }
export interface SimState {
  tour: TourId;
  cast: SimCast | null;
  pass: { mint: string; signature: string } | null;
  act: ActId | null;
  stops: SimStop[];
  choice: Choice | null;
  van: { at: string | null; to: string | null; ms: number };
  money: SimMoney;
  txs: SimTx[];
  note: string;
  doneMs: number | null;
}
export type SimEvent =
  | { type: "run"; tour: TourId; cast: SimCast }
  | { type: "pass"; mint: string; signature: string }
  | { type: "act"; act: ActId }
  | { type: "note"; text: string }
  | { type: "stops"; stops: SimStop[] }
  | { type: "stop"; id: string; patch: Partial<SimStop> }
  | { type: "add"; stop: SimStop; after: string }
  | { type: "choice"; choice: Choice }
  | { type: "chosen"; stop: string; option: string }
  | { type: "van"; to: string; ms: number }
  | ({ type: "tx" } & Omit<SimTx, "act">)
  | { type: "money"; add: Partial<SimMoney> }
  | { type: "done"; ms: number };

const NO_MONEY: SimMoney = { budget: 0, inEscrow: 0, refunded: 0, band: 0, venues: 0, greenroom: 0, returned: 0, solLent: 0, solBack: 0, accounts: 0, rent: 0 };
export const emptySim = (tour: TourId = "eight"): SimState => ({
  tour, cast: null, pass: null, act: null, stops: [], choice: null, van: { at: null, to: null, ms: 0 }, money: { ...NO_MONEY }, txs: [], note: "", doneMs: null,
});

export function reduce(state: SimState, event: SimEvent): SimState {
  switch (event.type) {
    case "run": return { ...state, tour: event.tour, cast: event.cast };
    case "pass": return { ...state, pass: { mint: event.mint, signature: event.signature } };
    case "act": return { ...state, act: event.act, note: "", choice: null };
    case "note": return { ...state, note: event.text };
    case "stops": return { ...state, stops: event.stops, van: { at: event.stops[0]?.id ?? null, to: null, ms: 0 } };
    case "stop": return { ...state, stops: state.stops.map((stop) => (stop.id === event.id ? { ...stop, ...event.patch } : stop)) };
    case "add": {
      const index = state.stops.findIndex((stop) => stop.id === event.after);
      return { ...state, stops: [...state.stops.slice(0, index + 1), event.stop, ...state.stops.slice(index + 1)] };
    }
    case "choice": return { ...state, choice: event.choice };
    case "chosen": return { ...state, choice: state.choice?.stop === event.stop ? { ...state.choice, chosen: event.option } : state.choice };
    case "van": return { ...state, van: { at: state.van.to ?? state.van.at, to: event.to, ms: event.ms } };
    case "tx": {
      const { label, signature, slot, signers, instructions, priority, at } = event;
      return { ...state, txs: [...state.txs, { label, signature, slot, signers, instructions, priority, at, act: state.act ?? undefined }] };
    }
    case "money": {
      const money = { ...state.money };
      for (const key of Object.keys(event.add) as (keyof SimMoney)[]) money[key] += event.add[key] ?? 0;
      return { ...state, money };
    }
    case "done": return { ...state, act: "done", choice: null, doneMs: event.ms };
  }
}

/** The stops the van drives to: everything that was not cancelled. */
export const onRoute = (stops: SimStop[]) => stops.filter((stop) => stop.state !== "missed" && stop.state !== "refunded");

export type Random = () => number;
export function shuffled<T>(items: readonly T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 50-60% of capacity, in the basis points the program stores. Targets land on 75, 80, 85 or 90 of 150. */
const SAFE_SALES = 92; // above every target
const TARGETS = [5_000, 5_333, 5_666, 6_000];
export const targetFor = (capacity: number, bps: number) => Math.ceil((capacity * bps) / 10_000);

export interface PlannedShow { city: City; targetBps: number; sales: number }
export interface TourPlan {
  shows: PlannedShow[];
  /** Route positions that will miss their target. */
  misses: number[];
  /** Waiting lists for the replacement shows, in the order the misses come up. */
  waiting: { fans: number; targetBps: number }[];
}

/** What the band keeps back for each show: 150 prepaid door scans and its own action fees. */
const RESERVE_PER_SHOW = 20_000;
/** The most tickets a tour's budget can pay for, with every replacement show booked. */
export const maxTickets = (tour: Tour) =>
  Math.floor((tour.budget.usdc - (tour.route.length + tour.misses[1]) * RESERVE_PER_SHOW - 100_000) / tour.price);

/** Two spare cities within reach, so the viewer has a real choice. */
const canMiss = ({ route }: Tour) => route.flatMap((_, i) => (i > 0 && i < route.length - 1
  && rerouteOptions(route[i - 1], route[i + 1], route.map(({ city }) => city), { fans: 0, targetBps: 5_000 }).length === 3 ? [i] : []));

/**
 * Draws one run of a tour. Some shows miss their target, never the first, the last or two in a row, so every
 * gap has a city on both sides to reroute between. If fans would spend more than the budget, the best sellers
 * sell a little less, but never too little to play.
 */
export function planTour(tour: Tour, random: Random = Math.random): TourPlan {
  const { route } = tour, pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const wanted = between(...tour.misses), possible = canMiss(tour), apart = route.length > 12 ? 3 : 2;
  let misses: number[] = [];
  for (let attempt = 0; misses.length < (attempt < 200 ? wanted : 1); attempt++) {
    misses = shuffled(possible, random).reduce<number[]>((list, i) => (list.length < wanted && list.every((j) => Math.abs(i - j) >= apart) ? [...list, i] : list), []);
  }
  misses.sort((a, b) => a - b);
  const targets = shuffled(route.map((_, i) => TARGETS[i % TARGETS.length]), random);
  // sold-out shows never include the first, so the good news builds
  const full = shuffled(route.map((_, i) => i).filter((i) => i > 0 && !misses.includes(i)), random).slice(0, tour.soldOut);
  const shows = route.map((city, index) => ({
    city, targetBps: targets[index],
    sales: misses.includes(index) ? between(30, 64) : full.includes(index) ? SIM_CAPACITY : SAFE_SALES + Math.floor(random() ** 1.5 * 36),
  }));
  const waiting = misses.map(() => ({ fans: between(89, 98), targetBps: pick([5_000, 5_333]) }));
  const most = maxTickets(tour), total = () => planTickets({ shows, misses, waiting });
  while (total() > most) {
    const hits = shows.filter(({ sales }) => sales > SAFE_SALES && sales < SIM_CAPACITY);
    (hits.length ? hits : misses.map((i) => shows[i])).reduce((best, show) => (show.sales > best.sales ? show : best)).sales -= 1;
  }
  return { shows, misses, waiting };
}

export const planTickets = (plan: TourPlan) =>
  plan.shows.reduce((sum, show) => sum + show.sales, 0) + plan.waiting.reduce((sum, w) => sum + w.fans, 0);

export interface Buy { fan: number; quantity: number }
/** Splits a show's sales over the fan wallets: full tens first, then the rest, in a random order of fans. */
export function splitSales(sales: number, random: Random = Math.random): Buy[] {
  const buyers = Math.ceil(sales / MAX_PER_FAN);
  if (buyers > SIM_FANS) throw new Error("More tickets than the fans can buy.");
  return shuffled([...Array(SIM_FANS).keys()], random).slice(0, buyers)
    .map((fan, index) => ({ fan, quantity: Math.min(MAX_PER_FAN, sales - index * MAX_PER_FAN) }));
}

/** The same buyers, cut to a smaller total. */
export function trimSales(buys: Buy[], sales: number): Buy[] {
  let left = sales;
  return buys.flatMap((buy) => {
    const quantity = Math.min(buy.quantity, left);
    left -= quantity;
    return quantity > 0 ? [{ ...buy, quantity }] : [];
  });
}

const LONGEST_LEG_KM = 720;
/**
 * What the band can do when a show falls out between `before` and `after`: the two spare cities that add the
 * least driving, or a day off. The smaller waiting list goes to the shorter detour, so there is a real choice.
 */
export function rerouteOptions(before: City, after: City, taken: string[], waiting: { fans: number; targetBps: number }): RerouteOption[] {
  const straight = drive(before, after);
  const target = targetFor(SIM_CAPACITY, waiting.targetBps);
  const cities = ALL_CITIES
    .filter((city) => !taken.includes(city.city))
    .map((city) => ({ city, legs: [drive(before, city), drive(city, after)] }))
    .filter(({ legs }) => legs.every((leg) => leg.km > 110 && leg.km < LONGEST_LEG_KM))
    .map(({ city, legs }) => ({ city, minutes: legs.map((leg) => leg.minutes), extra: legs[0].minutes + legs[1].minutes - straight.minutes }))
    .sort((a, b) => a.extra - b.extra)
    .slice(0, 2);
  const options: RerouteOption[] = cities.map(({ city, minutes, extra }, index) => ({
    id: city.city, kind: "city", city, title: city.city, minutes, extra, target,
    fans: index === 0 && cities.length === 2 ? waiting.fans - 8 : waiting.fans,
  }));
  if (options.length) options[0].recommended = true;
  options.push({ id: "rest", kind: "rest", title: "Take a day off", fans: 0, target: 0, minutes: [straight.minutes], extra: 0, ...(options.length ? {} : { recommended: true }) });
  return options;
}

export const driveText = ({ minutes }: RerouteOption) =>
  minutes.length === 1 ? `${formatMinutes(minutes[0])} straight on` : `${minutes.map(formatMinutes).join(" + ")} in the van`;

export const usdcText = (micro: number, digits = 2) => `${(micro / 1e6).toFixed(digits)} USDC`;
export function dayText(date: number) {
  const day = new Date(Date.UTC(Math.floor(date / 10000), (Math.floor(date / 100) % 100) - 1, date % 100));
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(day);
}
export function dateIn(days: number, now = Date.now()): number {
  const day = new Date(now + days * 86_400_000);
  return day.getUTCFullYear() * 10000 + (day.getUTCMonth() + 1) * 100 + day.getUTCDate();
}

/** The tour before anyone has said yes: what the picker shows. */
export const previewSim = (id: TourId): SimState => {
  const tour = tourById(id);
  return { ...emptySim(id), stops: tour.route.map((city, index) => ({
    ...city, id: city.city, date: dateIn(FIRST_SHOW_IN_DAYS + tour.days[index]), capacity: SIM_CAPACITY, target: SIM_CAPACITY / 2, sold: 0, scanned: 0, state: "planned",
  })) };
};

export interface RecordedRun { recordedAt: string; events: [number, SimEvent][] }
