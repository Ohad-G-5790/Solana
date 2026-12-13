/**
 * The simulation program from the band's side: one method per thing that happens on a tour, each one devnet
 * transaction (or a few). The program is the simulation copy of the escrow: see
 * `Greenroom Tours/simulation/simulation.patch` for exactly what differs from the real one.
 */
import { BorshAccountsCoder, BorshInstructionCoder, type Idl } from "@anchor-lang/core";
import { PublicKey, SystemProgram, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import rawIdl from "@/idl/simulation.json";
import { prepareCalendar, timeZoneForVenue } from "@/components/CapstoneCalendar";
import { ata, bn, capstoneTokenProgram, makeAtaInstruction, programInstruction, u32, type CapstoneConfig, type CapstoneShow } from "./capstone-chain";
import { closeTokenAccount, transferChecked } from "./capstone-demo";
import type { Courier } from "./sim-courier";
import { backstagePass, passInstructionName } from "./sim-pass";
import { SIM_BAND, SIM_CAPACITY, SIM_FEE, type Buy, type City } from "./tour-sim";

const idl = rawIdl as Idl;
const program = { idl, coder: new BorshInstructionCoder(idl), programId: new PublicKey(idl.address) };
const accounts = new BorshAccountsCoder(idl);
const errors = new Map((rawIdl as { errors?: { code: number; msg?: string; name: string }[] }).errors?.map((e) => [e.code, e.msg || e.name]) ?? []);

const pda = (...seeds: (string | PublicKey | Uint8Array)[]) => PublicKey.findProgramAddressSync(
  seeds.map((seed) => (seed instanceof PublicKey ? seed.toBuffer() : typeof seed === "string" ? Buffer.from(seed) : seed)), program.programId)[0];
const configPda = pda("config");
const ix = (name: string, args: Record<string, unknown>, addresses: Record<string, PublicKey | null>) => programInstruction(program, name, args, addresses);
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const VENUE_SPACE = 197; // a VenueProfile with its longest names; each venue pays for its own
const amountOf = (data: Uint8Array) => Buffer.from(data).readBigUInt64LE(64);

export type SimShow = CapstoneShow & { target_bps: number };
type SimPurchase = { buyer: PublicKey; entries: { quantity: number; refunded: boolean }[] };
export const lifecycle = (show: SimShow) => Object.keys(show.lifecycle)[0];

export function describeSimError(err: unknown): string {
  const custom = (err as { InstructionError?: [number, { Custom?: number }] })?.InstructionError?.[1]?.Custom;
  if (typeof custom === "number" && errors.has(custom)) return `The program refused a step: ${errors.get(custom)}.`;
  return `A devnet transaction failed: ${JSON.stringify(err)}`;
}

export async function simConfig(courier: Courier): Promise<CapstoneConfig> {
  const info = await courier.read((options) => courier.connection.getAccountInfo(configPda, options));
  if (!info) throw new Error("The simulation program is not set up on this network.");
  return accounts.decode<CapstoneConfig>("EscrowConfig", info.data);
}

const OTHER_PROGRAMS: Record<string, string | Record<number, string>> = {
  [SystemProgram.programId.toBase58()]: { 0: "create_account", 2: "transfer_sol" },
  [capstoneTokenProgram.toBase58()]: { 9: "close_token_account", 12: "transfer_usdc" },
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "create_token_account",
  ComputeBudget111111111111111111111111111111: "compute_budget",
};
/** The instruction's name in its program, for the log. */
export function instructionName({ programId, data }: TransactionInstruction): string {
  if (programId.equals(program.programId)) return program.coder.decode(Buffer.from(data))?.name ?? "unknown";
  const known = OTHER_PROGRAMS[programId.toBase58()] ?? passInstructionName(programId, data);
  return typeof known === "string" ? known : known?.[data[0]] ?? "other";
}

/** The run's temporary wallets, and the shows they opened. */
export interface Cast { band: Keypair; fans: Keypair[]; venues: Keypair[]; shows: { venue: number; date: number }[] }

export class Production {
  private readonly band: Keypair;
  private readonly profile: PublicKey;
  private readonly tour: PublicKey;
  private readonly bandTokens: PublicKey;

  constructor(private readonly courier: Courier, private readonly config: CapstoneConfig, private readonly cast: Cast) {
    this.band = cast.band;
    this.profile = pda("band", this.band.publicKey);
    this.tour = Production.tourAddress(this.band.publicKey);
    this.bandTokens = this.tokens(this.band.publicKey);
  }

  static tourAddress(band: PublicKey) { return pda("tour", pda("band", band), u32(0)); }
  private tokens(owner: PublicKey) { return ata(this.config.mint, owner); }
  private fee(payer = this.band.publicKey) {
    return {
      "fee.fee_payer": payer, "fee.config": configPda, "fee.mint": this.config.mint, "fee.fee_source": this.tokens(payer),
      "fee.fee_destination": this.tokens(this.config.greenroom), "fee.token_program": capstoneTokenProgram,
    };
  }
  private common() {
    return { config: configPda, mint: this.config.mint, token_program: capstoneTokenProgram, system_program: SystemProgram.programId };
  }
  private showAddress(venue: Keypair, date: number) { return pda("show", this.tour, pda("venue", venue.publicKey), u32(date)); }
  private purchase(show: PublicKey, fan: PublicKey) { return pda("ticket", show, fan); }
  private pay(to: PublicKey, amount: number) {
    return transferChecked(this.bandTokens, this.config.mint, this.tokens(to), this.band.publicKey, BigInt(amount));
  }
  private skip(show: PublicKey, to: "SalesDeadline" | "ShowDay" | "ShowOver" | "Outcome") {
    return ix("fast_forward", { to: { [to]: {} } }, { band: this.band.publicKey, show });
  }

  /* ---------- before the tour ---------- */

  /** The band signs up and plans the tour, and every fan wallet gets its ticket money. */
  async signUp(firstDate: number, days: number, purses: number[]) {
    const { band } = this, day = prepareCalendar(firstDate, "Europe/Berlin").showStart;
    await Promise.all([
      this.courier.send(`${SIM_BAND.name} plan a tour`, [
        ix("register_band", SIM_BAND, { authority: band.publicKey, band_profile: this.profile, system_program: SystemProgram.programId }),
        ix("create_tour", { tour_id: 0, name: "Foxes over Europe", region: "Europe", starts_at: bn(day - 10 * 86_400), ends_at: bn(day + (days + 10) * 86_400) },
          { band_authority: band.publicKey, band_profile: this.profile, tour: this.tour, system_program: SystemProgram.programId }),
      ], [band]),
      ...chunks(purses.map((amount, index) => ({ amount, fan: this.cast.fans[index].publicKey })), 8).map((group) =>
        this.courier.send(`${group.length} fans get their ticket money`, group.flatMap(({ fan, amount }) => [
          makeAtaInstruction(band.publicKey, this.config.mint, fan), ...(amount ? [this.pay(fan, amount)] : []),
        ]), [band])),
    ]);
  }

  /** The venue signs up, the band proposes the show and the venue accepts, in one transaction. */
  async book(venueIndex: number, city: City, date: number, targetBps: number, price: number): Promise<PublicKey> {
    const venue = this.cast.venues[venueIndex], { band } = this;
    const lat_e6 = Math.round(city.lat * 1e6), lng_e6 = Math.round(city.lng * 1e6), zone = timeZoneForVenue(lat_e6, lng_e6);
    const venueProfile = pda("venue", venue.publicKey), show = this.showAddress(venue, date), pair_cooldown = pda("cooldown", this.profile, venueProfile);
    this.rent ??= this.courier.read(() => this.courier.connection.getMinimumBalanceForRentExemption(VENUE_SPACE));
    const lamports = await this.rent;
    await this.courier.send(`${city.city}: show booked`, [
      SystemProgram.transfer({ fromPubkey: band.publicKey, toPubkey: venue.publicKey, lamports }),
      ix("register_venue", { name: city.venue, city: city.city, lat_e6, lng_e6, capacity: SIM_CAPACITY, time_zone: zone },
        { authority: venue.publicKey, venue_profile: venueProfile, system_program: SystemProgram.programId }),
      ix("propose_show", { terms: {
        show_date: date, venue_time_zone: zone, online_minute: null, utc_offsets: prepareCalendar(date, zone).utcOffsets,
        price: bn(price), capacity: SIM_CAPACITY, band_bps: 6000, venue_bps: 3000, target_bps: targetBps,
      } }, { ...this.common(), ...this.fee(), band: band.publicKey, band_profile: this.profile, venue_profile: venueProfile, tour: this.tour, pair_cooldown, show, vault: pda("vault", show) }),
      ix("accept_show", { door_staff: venue.publicKey }, { ...this.fee(), venue: venue.publicKey, show, pair_cooldown }),
    ], [band, venue]);
    return show;
  }
  private rent: Promise<number> | null = null;

  /** Up to four fans in one transaction: each signs, and the band pays the network fee and the storage. */
  sell(label: string, show: PublicKey, buys: Buy[]) {
    const fans = buys.map(({ fan }) => this.cast.fans[fan]);
    return this.courier.send(label, buys.map(({ quantity }, i) => ix("buy_ticket", { quantity }, {
      ...this.common(), ...this.fee(fans[i].publicKey), buyer: fans[i].publicKey, processor: this.band.publicKey,
      show, vault: pda("vault", show), purchase: this.purchase(show, fans[i].publicKey),
    })), [this.band, ...fans]);
  }

  /** The clock jumps to the sales deadline and the program decides every show in one transaction. */
  deadline(label: string, shows: PublicKey[]) {
    return this.courier.send(label, shows.flatMap((show) => [this.skip(show, "SalesDeadline"), ix("check_threshold", {}, { ...this.fee(), show })]), [this.band]);
  }

  async shows(addresses: PublicKey[]): Promise<(SimShow | null)[]> {
    if (!addresses.length) return [];
    const infos = await this.courier.read((options) => this.courier.connection.getMultipleAccountsInfo(addresses, options));
    return infos.map((info) => (info ? accounts.decode<SimShow>("EscrowShow", info.data) : null));
  }

  /** Every fan of a cancelled show gets the money back, and the show's escrow closes. */
  async refund(city: string, show: PublicKey, buys: Buy[]) {
    const groups = chunks(buys, 6);
    for (const [index, group] of groups.entries()) {
      await this.courier.send(`${city}: fans refunded`, [
        ...group.flatMap(({ fan }) => {
          const buyer = this.cast.fans[fan].publicKey, purchase = this.purchase(show, buyer);
          return [this.refundIx(show, purchase, buyer), this.closePurchaseIx(show, purchase)];
        }),
        ...(index === groups.length - 1 ? [this.closeVaultIx(show, null)] : []),
      ], [this.band]);
    }
  }

  /* ---------- show night ---------- */

  /** The venue prepays the door scans, the doors open and one fan and friends are checked in. */
  doors(label: string, venue: Keypair, show: PublicKey, guests: Buy) {
    const { band } = this, scan_vault = pda("scan_budget", show);
    const door = { ...this.common(), door_staff: venue.publicKey, processor: band.publicKey, show, scan_vault,
      purchase: this.purchase(show, this.cast.fans[guests.fan].publicKey), greenroom_tokens: this.tokens(this.config.greenroom) };
    return this.courier.send(label, [
      makeAtaInstruction(band.publicKey, this.config.mint, venue.publicKey),
      this.pay(venue.publicKey, SIM_CAPACITY * SIM_FEE),
      ix("fund_scan_budget", {}, { ...this.common(), ...this.fee(), venue: venue.publicKey, processor: band.publicKey, show, venue_tokens: this.tokens(venue.publicKey), scan_vault }),
      this.skip(show, "ShowDay"),
      ...Array.from({ length: guests.quantity }, (_, ticket_index) => ix("record_check_in", { purchase_index: 0, ticket_index }, door)),
    ], [band, venue]);
  }

  /** Both sides confirm the show was played, the outcome is final and escrow pays everyone. */
  payout(label: string, venue: Keypair, show: PublicKey) {
    const confirm = (organizer: PublicKey) => ix("confirm_played", {}, { ...this.fee(), organizer, show });
    return this.courier.send(label, [
      this.skip(show, "ShowOver"), confirm(this.band.publicKey), confirm(venue.publicKey), this.skip(show, "Outcome"),
      ix("finalize_show", {}, { ...this.fee(), show }), this.settleIx(show, venue.publicKey),
    ], [this.band, venue]);
  }

  private settleIx(show: PublicKey, venue: PublicKey) {
    return ix("settle_show", {}, { ...this.fee(), show, vault: pda("vault", show), band_tokens: this.bandTokens, venue_tokens: this.tokens(venue) });
  }
  private refundIx(show: PublicKey, purchase: PublicKey, buyer: PublicKey, purchase_index = 0) {
    return ix("refund_ticket", { purchase_index }, { ...this.common(), processor: this.band.publicKey, show, purchase,
      vault: pda("vault", show), buyer_tokens: this.tokens(buyer), processor_tokens: this.bandTokens });
  }
  private closePurchaseIx(show: PublicKey, purchase: PublicKey) {
    return ix("close_purchase", {}, { ...this.fee(), show, purchase, storage_payer: this.band.publicKey });
  }
  private closeVaultIx(show: PublicKey, scannedBy: PublicKey | null) {
    return ix("close_vault", {}, { ...this.fee(), show, vault: pda("vault", show), band: this.band.publicKey, band_tokens: this.bandTokens,
      scan_vault: scannedBy && pda("scan_budget", show), venue_tokens: scannedBy && this.tokens(scannedBy), scan_rent_payer: scannedBy && this.band.publicKey });
  }

  /**
   * A played show's ticket records and vault close while the tour goes on, several shows to a transaction.
   * What is left over at the end is closed by `closeOut`.
   */
  retire(show: PublicKey, venue: Keypair, buys: Buy[]): Promise<unknown> {
    this.records.push(...buys.map(({ fan }) => this.closePurchaseIx(show, this.purchase(show, this.cast.fans[fan].publicKey))));
    this.vaults.push(this.closeVaultIx(show, venue.publicKey));
    const full = (list: TransactionInstruction[], size: number) => chunks(list.splice(0, list.length - (list.length % size)), size);
    return Promise.all([
      ...full(this.records, 10).map((group) => this.courier.send("Ticket records closed", group, [this.band])),
      ...full(this.vaults, 3).map((group) => this.courier.send("Escrow vaults closed", group, [this.band])),
    ]);
  }
  private records: TransactionInstruction[] = [];
  private vaults: TransactionInstruction[] = [];

  /* ---------- after the tour ---------- */

  /** The encore: a one-of-a-kind backstage pass for the viewer, and a thank-you written on Solana with it. */
  async encore(home: PublicKey, facts: [string, string][]): Promise<{ mint: PublicKey; account: PublicKey; signature: string }> {
    const { mint, account, space, instructions } = backstagePass(this.band.publicKey, home, facts);
    const lamports = await this.courier.read(() => this.courier.connection.getMinimumBalanceForRentExemption(space));
    const signature = await this.courier.send("Encore: your Turbin3 backstage pass", instructions(lamports), [this.band, mint]);
    return { mint: mint.publicKey, account, signature };
  }

  /**
   * What stays on Solana when everything else is closed: the band, the tour, every venue and show, and the pass.
   * The rent of these accounts is most of what a tour costs in SOL.
   */
  async remains(pass: PublicKey[]): Promise<{ accounts: number; rent: number }> {
    const places = this.cast.shows.flatMap(({ venue, date }) => {
      const profile = pda("venue", this.cast.venues[venue].publicKey);
      return [profile, this.showAddress(this.cast.venues[venue], date), pda("cooldown", this.profile, profile)];
    });
    const infos = await Promise.all(chunks([this.profile, this.tour, ...places, ...pass], 100).map((part) =>
      this.courier.read((options) => this.courier.connection.getMultipleAccountsInfo(part, options))));
    const kept = infos.flat().flatMap((info) => info ?? []);
    return { accounts: kept.length, rent: kept.reduce((sum, { lamports }) => sum + lamports, 0) };
  }

  /**
   * Closes whatever the chain still holds, in any state a run can stop in: open shows are cancelled, tickets
   * refunded, records and vaults closed, and every token and lamport goes to `home`.
   */
  async closeOut(home: PublicKey): Promise<{ usdc: number; lamports: number }> {
    const { courier, band } = this, { fans, venues } = this.cast, { mint } = this.config;
    const read = async (addresses: PublicKey[]) =>
      (await Promise.all(chunks(addresses, 100).map((part) => courier.read((options) => courier.connection.getMultipleAccountsInfo(part, options))))).flat();
    const list = this.cast.shows.map(({ venue, date }) => ({ venue: venues[venue], show: this.showAddress(venues[venue], date) }));

    let states = await this.shows(list.map(({ show }) => show));
    const inState = (...names: string[]) => list.filter((_, i) => states[i] && names.includes(lifecycle(states[i]!)));
    const open = inState("OnSale", "SalesConfirmed"), played = inState("Played");
    if (open.length || played.length) {
      await Promise.all([
        ...open.map(({ venue, show }) => courier.send("Open show cancelled", [ix("cancel_show", {}, { ...this.fee(), band: band.publicKey, venue: venue.publicKey, show })], [band, venue])),
        ...played.map(({ venue, show }) => courier.send("Show paid out", [this.settleIx(show, venue.publicKey)], [band])),
      ]);
      states = await this.shows(list.map(({ show }) => show));
    }

    const live = list.flatMap((entry, i) => (states[i] && !states[i]!.vault_closed ? [{ ...entry, state: states[i]! }] : []));
    const seats = live.flatMap((entry) => fans.map((fan) => ({ ...entry, purchase: this.purchase(entry.show, fan.publicKey) })));
    const found = await read(seats.map(({ purchase }) => purchase));
    const refunds: TransactionInstruction[] = [], closes: TransactionInstruction[] = [];
    seats.forEach(({ show, state, purchase }, i) => {
      const info = found[i];
      if (!info) return;
      const { buyer, entries } = accounts.decode<SimPurchase>("Purchase", info.data);
      if (lifecycle(state) === "Cancelled") entries.forEach((entry, index) => { if (!entry.refunded) refunds.push(this.refundIx(show, purchase, buyer, index)); });
      closes.push(this.closePurchaseIx(show, purchase));
    });
    await Promise.all(chunks(refunds, 6).map((group) => courier.send("Tickets refunded", group, [band])));
    await Promise.all([
      ...chunks(closes, 10).map((group) => courier.send("Ticket records closed", group, [band])),
      ...chunks(live, 3).map((group) =>
        courier.send("Escrow vaults closed", group.map(({ venue, show, state }) => this.closeVaultIx(show, state.scan_budget_funded ? venue.publicKey : null)), [band])),
    ]);

    const owners = [...fans, ...venues];
    const infos = await read(owners.map((owner) => this.tokens(owner.publicKey)));
    const purses = owners.flatMap((owner, i) => (infos[i] ? [{ owner, amount: amountOf(infos[i]!.data) }] : []));
    await Promise.all(chunks(purses, 5).map((group) => courier.send("Temporary wallets emptied", group.flatMap(({ owner, amount }) => [
      ...(amount > 0n ? [transferChecked(this.tokens(owner.publicKey), mint, this.bandTokens, owner.publicKey, amount)] : []),
      closeTokenAccount(this.tokens(owner.publicKey), band.publicKey, owner.publicKey),
    ]), [band, ...group.map(({ owner }) => owner)])));

    const [tokens] = await read([this.bandTokens]);
    const usdc = tokens ? amountOf(tokens.data) : 0n;
    if (tokens) {
      await courier.send("USDC back to your wallet", [
        ...(usdc > 0n ? [transferChecked(this.bandTokens, mint, this.tokens(home), band.publicKey, usdc)] : []),
        closeTokenAccount(this.bandTokens, band.publicKey, band.publicKey),
      ], [band]);
    }
    const lamports = await courier.read((options) => courier.connection.getBalance(band.publicKey, options)) - 5_000;
    if (lamports > 0) await courier.send("SOL back to your wallet", [SystemProgram.transfer({ fromPubkey: band.publicKey, toPubkey: home, lamports })], [band]);
    return { usdc: Number(usdc), lamports: Math.max(0, lamports) };
  }
}
