/**
 * Runs the tour simulation on Solana devnet with real transactions, from the budget to the money coming home.
 *
 * The viewer's wallet approves one transaction that lends a temporary band wallet the tour's budget in devnet USDC
 * and SOL. The band then pays for everything: 15 fan wallets and one wallet per venue sign their own actions but
 * never need SOL. Which shows are cancelled is read back from the chain, not assumed.
 *
 * The temporary keys stay in this browser's storage until their funds are back, so a run that stops halfway
 * can be closed out later with `recoverTour`.
 */
import { utils } from "@anchor-lang/core";
import { Keypair, SystemProgram, Transaction, type PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";
import { ata, makeAtaInstruction, type CapstoneWallet } from "./capstone-chain";
import { transferChecked } from "./capstone-demo";
import { Courier, Expired, message, simConnection, sleep } from "./sim-courier";
import { describeSimError, instructionName, lifecycle, Production, simConfig, type Cast } from "./sim-production";
import type { Tour } from "./sim-tours";
import { tempWallets } from "./temp-wallets";
import {
  CHOICE_MS, dateIn, dayText, FIRST_SHOW_IN_DAYS, planTour, rerouteOptions, SIM_CAPACITY, SIM_FANS, SIM_FEE, splitSales, targetFor, trimSales,
  type Buy, type Choice, type PlannedShow, type SimEvent, type SimMoney, type SimStop,
} from "./tour-sim";

const LOOK_AHEAD = 8;
const TOKEN_ACCOUNT_SPACE = 165;
const STORE = "greenroom-tour-simulation";

const stopped = tempWallets<{ presenter: string; band: string; fans: string[]; venues: string[]; shows: Cast["shows"] }>(STORE);

function remember(presenter: PublicKey, cast: Cast) {
  const secret = (key: Keypair) => utils.bytes.bs58.encode(key.secretKey);
  stopped.keep(cast.band.publicKey.toBase58(), {
    presenter: presenter.toBase58(), band: secret(cast.band), fans: cast.fans.map(secret), venues: cast.venues.map(secret), shows: cast.shows,
  });
}

/** Stopped runs' temporary wallets still hold this viewer's funds. */
export const hasLeftovers = async (presenter: PublicKey) => (await stopped.of(presenter.toBase58())).length > 0;

/** Closes out every run that stopped halfway and returns everything it still holds. `waiting`: an empty one may still receive its money. */
export async function recoverTour(presenter: PublicKey, connection = simConnection()) {
  const key = (secret: string) => Keypair.fromSecretKey(utils.bytes.bs58.decode(secret)), total = { usdc: 0, lamports: 0, waiting: false };
  for (const [run, saved] of await stopped.of(presenter.toBase58())) {
    const cast: Cast = { band: key(saved.band), fans: saved.fans.map(key), venues: saved.venues.map(key), shows: saved.shows };
    const courier = new Courier(connection, { describe: describeSimError });
    courier.watch(cast.band.publicKey);
    const release = stopped.hold(run); // so nobody returns it twice
    try {
      const back = await new Production(courier, await simConfig(courier), cast).closeOut(presenter);
      if (back.usdc || back.lamports || !stopped.mayStillArrive(saved)) stopped.drop(run);
      else total.waiting = true;
      total.usdc += back.usdc;
      total.lamports += back.lamports;
    } finally {
      courier.stop();
      await release();
    }
  }
  return total;
}

/** What the wallet holds on devnet. */
export async function simFunds(presenter: PublicKey, connection = simConnection()): Promise<Funds> {
  const courier = new Courier(connection);
  const { mint } = await simConfig(courier);
  const [wallet, tokens] = await courier.read((options) => connection.getMultipleAccountsInfo([presenter, ata(mint, presenter)], options));
  const sol = wallet?.lamports ?? 0, usdc = tokens ? Number(Buffer.from(tokens.data).readBigUInt64LE(64)) : 0;
  return { sol, usdc };
}
export interface Funds { sol: number; usdc: number }
export const canFund = ({ sol, usdc }: Funds, { budget }: Tour) => sol >= budget.lamports + 5_000_000 && usdc >= budget.usdc;

export interface SimHost {
  report(event: SimEvent): void;
  /** Resolves with the option the viewer picked, or the recommended one when the time is up. */
  choose(choice: Choice): Promise<string>;
  /** Devnet has been quiet for a while, or speaks again. */
  slow?(quiet: boolean): void;
}
/** Even a busy tour hears something more often than this. */
const QUIET_MS = 12_000;

interface Night extends PlannedShow { venue: number; buys: Buy[]; sold: number; show: PublicKey | null; stop: SimStop }

/** Runs one tour from start to finish. Throws on the first failed step; `recoverTour` then returns what is left. */
export async function runTour(presenter: CapstoneWallet, tour: Tour, host: SimHost, connection = simConnection()): Promise<void> {
  const started = Date.now();
  let heard = started, viewersTurn = false;
  const report = (event: SimEvent) => { heard = Date.now(); host.report(event); };
  /** Silence is normal while the viewer reads the wallet or picks a city. */
  const askViewer = async <T,>(question: Promise<T>): Promise<T> => {
    viewersTurn = true;
    try { return await question; } finally { viewersTurn = false; heard = Date.now(); }
  };
  const courier = new Courier(connection, {
    onTx: (tx) => report({ type: "tx", ...tx, at: Date.now() - started }), describe: describeSimError, name: instructionName,
  });
  const money = (add: Partial<SimMoney>) => report({ type: "money", add });
  const patch = (night: Night, change: Partial<SimStop>) => report({ type: "stop", id: night.stop.id, patch: change });

  const plan = planTour(tour), { price, budget, pace } = tour;
  const spare = plan.waiting.map(({ fans }) => splitSales(fans));
  const nights: Night[] = plan.shows.map((show, index) => ({
    ...show, venue: index, buys: splitSales(show.sales), sold: 0, show: null,
    stop: { ...show.city, id: show.city.city, date: dateIn(FIRST_SHOW_IN_DAYS + tour.days[index]), capacity: SIM_CAPACITY,
      target: targetFor(SIM_CAPACITY, show.targetBps), sold: 0, scanned: 0, state: "planned" },
  }));
  const keys = (count: number) => Array.from({ length: count }, () => Keypair.generate());
  const cast: Cast = { band: Keypair.generate(), fans: keys(SIM_FANS), venues: keys(nights.length + spare.length), shows: [] };

  // 1. one approval: the viewer lends the band the tour's budget
  report({ type: "run", tour: tour.id, cast: { band: cast.band.publicKey.toBase58(), venues: cast.venues.length, fans: cast.fans.length, tour: Production.tourAddress(cast.band.publicKey).toBase58() } });
  report({ type: "act", act: "fund" });
  report({ type: "stops", stops: nights.map(({ stop }) => stop) });
  const config = await simConfig(courier);
  const production = new Production(courier, config, cast);
  courier.watch(cast.band.publicKey);
  const release = stopped.hold(cast.band.publicKey.toBase58());
  const listening = setInterval(() => host.slow?.(!viewersTurn && Date.now() - heard > QUIET_MS), 1_000);
  try {
    await play();
  } finally {
    clearInterval(listening);
    host.slow?.(false);
    courier.stop();
    await release();
  }

  async function play() {
    const deposit = await lendBudget();
    money({ budget: budget.usdc, solLent: budget.lamports + deposit });

    // 2. the band signs up, the fans get their ticket money, and every venue says yes
    report({ type: "act", act: "book" });
    const orders = [...nights.map(({ buys }) => buys), ...spare].flat();
    await production.signUp(nights[0].stop.date, tour.days.at(-1)!, cast.fans.map((_, fan) =>
      orders.filter((buy) => buy.fan === fan).reduce((sum, { quantity }) => sum + quantity * price + SIM_FEE, 0)));
    const book = async (night: Night) => {
      // written down first: a run that stops right after the booking still finds the show
      cast.shows.push({ venue: night.venue, date: night.stop.date });
      remember(presenter.publicKey, cast);
      night.show = await production.book(night.venue, night.city, night.stop.date, night.targetBps, price);
      patch(night, { state: "selling", show: night.show.toBase58() });
    };
    await Promise.all(nights.map(book));

    // 3. real purchases, a few fans at a time, in every city at once
    report({ type: "act", act: "sell" });
    const sales = (night: Night) => Array.from({ length: Math.ceil(night.buys.length / 4) }, (_, i) => night.buys.slice(i * 4, i * 4 + 4)).map((buys) => async () => {
      const count = buys.reduce((sum, { quantity }) => sum + quantity, 0);
      await production.sell(`${night.city.city}: ${count} tickets sold`, night.show!, buys);
      night.sold += count;
      patch(night, { sold: night.sold });
      money({ inEscrow: count * price });
    });
    const queues = nights.map(sales);
    await Promise.all([0, 1, 2, 3].flatMap((round) => queues.flatMap((queue) => (queue[round] ? [queue[round]()] : []))));
    await sleep(1_200);

    // 4. the deadline: the program, not this page, decides who plays
    const decide = async (list: Night[], pause: number): Promise<Night[]> => {
      const addresses = list.map(({ show }) => show!), groups = Array.from({ length: Math.ceil(list.length / 8) }, (_, i) => i * 8);
      await Promise.all(groups.map((from) => {
        const part = list.slice(from, from + 8), names = part.length > 1 ? `${part[0].city.city} to ${part.at(-1)!.city.city}` : part[0].city.city;
        return production.deadline(`${names}: ${part.length > 1 ? "targets" : "target"} checked`, addresses.slice(from, from + 8));
      }));
      const states = await production.shows(addresses);
      const missed: Night[] = [];
      for (const [index, night] of list.entries()) {
        const cancelled = lifecycle(states[index]!) === "Cancelled";
        patch(night, { state: cancelled ? "missed" : "confirmed", sold: states[index]!.sold });
        if (cancelled) missed.push(night);
        await sleep(pause);
      }
      return missed;
    };
    report({ type: "act", act: "deadline" });
    const missed = await decide(nights, Math.min(750, 7_500 / nights.length));
    await sleep(1_500);

    // 5. refunds go out while the viewer picks what to do with each gap
    const route = [...nights], background: Promise<unknown>[] = [];
    const later = (work: Promise<unknown>) => { work.catch(() => { /* awaited below */ }); background.push(work); };
    if (missed.length) report({ type: "act", act: "reroute" });
    for (const night of missed) {
      later(production.refund(night.city.city, night.show!, night.buys).then(() => {
        const amount = night.sold * price;
        patch(night, { state: "refunded" });
        money({ inEscrow: -amount, refunded: amount });
      }));
    }
    for (const [index, night] of missed.entries()) {
      const place = route.indexOf(night), waiting = plan.waiting[index];
      const options = rerouteOptions(route[place - 1].city, route[place + 1].city, route.map(({ city }) => city.city), waiting);
      const choice: Choice = { stop: night.stop.id, options, ms: CHOICE_MS, index: index + 1, of: missed.length };
      report({ type: "choice", choice });
      const picked = await askViewer(host.choose(choice)), option = options.find(({ id }) => id === picked) ?? options[0];
      report({ type: "chosen", stop: night.stop.id, option: option.id });
      patch(night, { solvedBy: option.id });
      if (option.city) {
        const next: Night = {
          city: option.city, targetBps: waiting.targetBps, sales: option.fans, venue: nights.length + index, buys: trimSales(spare[index], option.fans), sold: 0, show: null,
          stop: { ...option.city, id: option.id, date: night.stop.date, capacity: SIM_CAPACITY, target: option.target, sold: 0, scanned: 0, state: "planned", replaces: night.stop.id },
        };
        route.splice(place + 1, 0, next);
        report({ type: "add", stop: next.stop, after: night.stop.id });
        later(book(next).then(() => Promise.all(sales(next).map((sell) => sell()))).then(() => decide([next], 0)));
      }
      await sleep(1_600);
    }
    await Promise.all(background);
    if (missed.length) await sleep(1_800);

    // 6. the tour: each show is played and paid out on-chain while the van is still on its way there
    report({ type: "act", act: "tour" });
    const states = await production.shows(route.map(({ show }) => show!));
    const closing: Promise<unknown>[] = [];
    const playing = route.filter((_, index) => lifecycle(states[index]!) === "SalesConfirmed").reduce<{ night: Night; doors: Promise<unknown>; paid: Promise<unknown>; scanned: number }[]>((list, night) => {
      const venue = cast.venues[night.venue], guests = night.buys.reduce((best, buy) => (buy.quantity > best.quantity ? buy : best));
      // a few shows ahead of the van, so it finds the next one ready without the last one jumping the queue
      const doors = Promise.resolve(list.at(-LOOK_AHEAD)?.paid).then(() => production.doors(`${night.city.city}: doors open, ${guests.quantity} tickets scanned`, venue, night.show!, guests));
      const paid = doors.then(() => production.payout(`${night.city.city}: show played, everyone paid`, venue, night.show!));
      paid.catch(() => { /* awaited below */ });
      closing.push(paid.then(() => production.retire(night.show!, venue, night.buys)).catch(() => { /* closeOut finds what is still open */ }));
      return [...list, { night, doors, paid, scanned: guests.quantity }];
    }, []);
    for (const [index, { night, doors, paid, scanned }] of playing.entries()) {
      const ms = index ? pace.drive : 600;
      report({ type: "van", to: night.stop.id, ms });
      await sleep(ms);
      await doors;
      patch(night, { state: "doors", scanned });
      await Promise.all([paid, sleep(pace.doors)]);
      const gross = night.sold * price, venue = Math.floor(gross * 0.3), greenroom = Math.floor(gross * 0.1), band = gross - venue - greenroom;
      patch(night, { state: "paid", payout: { band, venue, greenroom } });
      money({ inEscrow: -gross, band, venues: venue, greenroom });
      await sleep(pace.rest);
    }

    // 7. records and vaults close, and what is left goes back to the viewer
    report({ type: "act", act: "return" });
    const people = playing.reduce((sum, { night }) => sum + night.sold, 0), dates = [...playing.map(({ night }) => night.stop.date)].sort((a, b) => a - b);
    let pass: PublicKey[] = [];
    try {
      const { mint, account, signature } = await production.encore(presenter.publicKey, [
        ["Tour", `${tour.title}, ${playing.length} shows played`], ["Crowd", `${people} people`], ["Dates", `${dayText(dates[0])} to ${dayText(dates.at(-1)!)}`],
      ]);
      pass = [mint, account];
      report({ type: "pass", mint: mint.toBase58(), signature });
    } catch { /* the pass is a present: the tour's money matters more, so a failed mint never stops it */ }
    await Promise.all(closing);
    const back = await production.closeOut(presenter.publicKey);
    stopped.drop(cast.band.publicKey.toBase58());
    money({ returned: back.usdc, solBack: back.lamports, ...await production.remains(pass) });
    report({ type: "done", ms: Date.now() - started });
  }

  /** Returns the deposit for the band's USDC account, which the viewer pays on top of the budget and gets back too. */
  async function lendBudget(): Promise<number> {
    const { mint } = config, band = cast.band.publicKey, run = band.toBase58();
    const [{ blockhash, lastValidBlockHeight }, deposit] = await Promise.all([
      courier.blockhash(), courier.read(() => connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE)),
    ]);
    const tx = new Transaction({ feePayer: presenter.publicKey, blockhash, lastValidBlockHeight }).add(
      SystemProgram.transfer({ fromPubkey: presenter.publicKey, toPubkey: band, lamports: budget.lamports }),
      makeAtaInstruction(presenter.publicKey, mint, band),
      transferChecked(ata(mint, presenter.publicKey), mint, ata(mint, band), presenter.publicKey, BigInt(budget.usdc)),
    );
    remember(presenter.publicKey, cast);
    let signed: Transaction;
    try {
      signed = await askViewer(presenter.signTransaction(tx));
    } catch (error) {
      stopped.drop(run);
      throw new Error(`The wallet did not approve the budget. ${message(error)}`);
    }
    report({ type: "note", text: "Approved. The money is on its way to the band." });
    try {
      await courier.track("You lend the band its budget", signed, lastValidBlockHeight);
    } catch (error) {
      if (!(error instanceof Expired) || await courier.read((options) => connection.getBalance(band, options)) > 0) throw error;
      stopped.drop(run);
      throw new Error("Your approval reached devnet too late, so nothing was lent. Please try again.");
    }
    return deposit;
  }
}
