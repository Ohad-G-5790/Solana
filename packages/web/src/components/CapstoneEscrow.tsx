"use client";

import { useAnchorWallet } from "@solana/wallet-adapter-react";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { WalletButton } from "./WalletButton";
import {
  bn, buildShowAction, capstoneBand, capstoneConfig,
  capstoneInstruction, capstoneProgramId, capstonePurchase, capstoneShows,
  capstoneVenue, decodePartial, encodePartial, finishCancelTransaction, pda, prepareCapstone, sendCapstone,
  sendShowAction, showLifecycle, sponsorUrl, actionFeeAccounts, capstoneTokenProgram, u32,
} from "@/lib/capstone-chain";
import { prepareCalendar, timeZoneForVenue } from "./CapstoneCalendar";
import styles from "./CapstoneEscrow.module.css";

type Wallet = NonNullable<ReturnType<typeof useAnchorWallet>>;
type Config = NonNullable<Awaited<ReturnType<typeof capstoneConfig>>>;
type Show = Awaited<ReturnType<typeof capstoneShows>>[number];
type Purchase = NonNullable<Awaited<ReturnType<typeof capstonePurchase>>>;
type Action = Parameters<typeof sendShowAction>[3];
type Args = Parameters<typeof sendShowAction>[4];

const system_program = SystemProgram.programId;
const STATE = {
  proposed: "Awaiting venue approval", on_sale: "On sale", sales_confirmed: "Sales target reached",
  played: "Played", cancelled: "Cancelled", settled: "Settled",
};

function showDate(value: number) {
  const digits = String(value).padStart(8, "0");
  return digits.slice(0, 4) + "-" + digits.slice(4, 6) + "-" + digits.slice(6, 8);
}

function localTime(seconds: { toString(): string }, zone: string) {
  const value = new Date(Number(seconds.toString()) * 1000);
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(value);
  } catch {
    return value.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
}

function amount(value: { toString(): string }) {
  const decimal = value.toString().padStart(7, "0");
  return decimal.slice(0, -6) + "." + decimal.slice(-6).replace(/0{1,4}$/, "") + " USDC";
}

function read(data: FormData, key: string) {
  const value = String(data.get(key) ?? "").trim();
  if (!value) throw new Error(`Enter ${key.replaceAll("_", " ")}.`);
  return value;
}

function integer(data: FormData, name: string, min: number, max: number) {
  const value = Number(read(data, name));
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Enter a whole number from ${min} to ${max} for ${name}.`);
  return value;
}

function usdcPrice(value: string) {
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) throw new Error("Enter a USDC price with up to six decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const base = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (base <= 10_000n) throw new Error("Ticket price must be greater than 0.01 USDC.");
  return bn(base);
}

function actionForm(handler: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handler(new FormData(event.currentTarget));
  };
}

function Field({ label, name, ...attrs }: { label: string; name: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name">) {
  return <label className={styles.field}>{label}<input required name={name} {...attrs} /></label>;
}

export function CapstoneEscrow() {
  const wallet = useAnchorWallet();
  const [config, setConfig] = useState<Config | null>(null);
  const [shows, setShows] = useState<Show[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [sponsorAvailable, setSponsorAvailable] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState<{ label: string; text: string; signature?: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [profileTab, setProfileTab] = useState<"band" | "venue" | "tour" | "proposal">("proposal");
  const [buyerAddress, setBuyerAddress] = useState("");
  const [ticketQuantity, setTicketQuantity] = useState('1');
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [cancelPacket, setCancelPacket] = useState("");
  const [proposalDraft, setProposalDraft] = useState<{ instruction: TransactionInstruction; message: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const current = await capstoneConfig();
      const rows = current ? await capstoneShows() : [];
      setConfig(current);
      setShows(rows.sort((a, b) => a.account.show_date - b.account.show_date));
      setSelected((value) => rows.some((row) => row.publicKey.toBase58() === value) ? value : rows[0]?.publicKey.toBase58() ?? "");
      setNow(Math.floor(Date.now() / 1000));
      setLoadError("");
    } catch (error) {
      setConfig(null);
      setShows([]);
      setLoadError(error instanceof Error ? error.message : "The chain could not be reached.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => { void refresh(); }, 0);
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    const update = async () => {
      try {
        const response = sponsorUrl ? await fetch(sponsorUrl, { signal: controller.signal, cache: "no-store" }) : null;
        const outcome = response?.ok ? await response.json() as { available?: boolean } : null;
        if (!controller.signal.aborted) setSponsorAvailable(outcome?.available === true);
      } catch {
        if (!controller.signal.aborted) setSponsorAvailable(false);
      }
    };
    void update();
    const timer = setInterval(() => { if (!document.hidden) void update(); }, 15000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);

  const canSponsor = sponsorAvailable === true || !!(wallet && config?.processor.equals(wallet.publicKey));
  const show = shows.find((row) => row.publicKey.toBase58() === selected);
  const walletKey = wallet?.publicKey.toBase58() ?? "";
  const activeBuyer = buyerAddress || walletKey;
  const refreshPurchase = useCallback(async () => {
    if (!selected || !activeBuyer) return null;
    try {
      return await capstonePurchase(new PublicKey(selected), new PublicKey(activeBuyer));
    } catch { return null; }
  }, [selected, activeBuyer]);

  useEffect(() => {
    let current = true;
    void refreshPurchase().then((value) => { if (current) setPurchase(value); });
    return () => { current = false; };
  }, [refreshPurchase]);

  async function run(label: string, action: () => Promise<string | void>, confirmedText = "Confirmed on Solana.") {
    if (busy) return;
    setBusy(true);
    setNotice({ label, text: "Waiting for your wallet and confirmation on Solana…" });
    try {
      const signature = await action();
      setNotice({ label, text: signature ? confirmedText : "Ready for review.", signature: signature ?? undefined });
      if (signature) {
        await refresh();
        setPurchase(await refreshPurchase());
      }
    } catch (error) {
      setNotice({ label, text: error instanceof Error ? error.message : "Transaction could not be confirmed.", error: true });
    } finally { setBusy(false); }
  }

  function sendProfile(profile: "band" | "venue" | "tour", data: FormData, signer: Wallet) {
    return run(profile === "tour" ? "Create tour" : `Register ${profile}`, async () => {
      const authority = signer.publicKey;
      const band_profile = pda("band", authority);
      if (profile === "band") {
        return sendCapstone(signer, [capstoneInstruction("register_band",
          { name: read(data, "name"), genre: read(data, "genre") }, { authority, band_profile, system_program })]);
      }
      if (profile === "venue") {
        const latitude = Number(read(data, "latitude"));
        const longitude = Number(read(data, "longitude"));
        const lat_e6 = Math.round(latitude * 1e6);
        const lng_e6 = Math.round(longitude * 1e6);
        const time_zone = timeZoneForVenue(lat_e6, lng_e6);
        return sendCapstone(signer, [capstoneInstruction("register_venue", {
          name: read(data, "name"), city: read(data, "city"), lat_e6, lng_e6, time_zone,
          capacity: integer(data, "capacity", 1, 200_000),
        }, { authority, venue_profile: pda("venue", authority), system_program })]);
      }
      const band = await capstoneBand(authority);
      if (!band) throw new Error("Register your band before creating a tour.");
      const tour_id = band.tours_created;
      const starts = Date.parse(read(data, "from") + "T00:00:00Z");
      const ends = Date.parse(read(data, "through") + "T00:00:00Z");
      if (!Number.isFinite(starts) || !Number.isFinite(ends) || starts > ends) throw new Error("Choose a valid tour date range.");
      return sendCapstone(signer, [capstoneInstruction("create_tour", {
        tour_id, name: read(data, "name"), region: read(data, "region"),
        starts_at: bn(starts / 1000 - 86400), ends_at: bn(ends / 1000 + 2 * 86400 - 1),
      }, { band_authority: authority, band_profile, tour: pda("tour", band_profile, u32(tour_id)), system_program })]);
    });
  }

  async function preview(data: FormData) {
    if (!config || !wallet) return;
    setProposalDraft(null);
    return run("Review terms", async () => {
      const venue = new PublicKey(read(data, "venue_wallet"));
      const venueAccount = await capstoneVenue(venue);
      if (!venueAccount) throw new Error("Ask the venue to register its wallet before proposing a show.");
      const tourId = integer(data, "tour_id", 0, 0xffffffff);
      const slot = String(data.get("online_close") || "");
      const minute = slot ? Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3, 5)) : null;
      const date = Number(read(data, "date").replaceAll("-", ""));
      const calendar = prepareCalendar(date, venueAccount.time_zone, minute);
      if (calendar.bookingCutoff <= Math.floor(Date.now() / 1000)) throw new Error("The booking cutoff has passed. Choose a later show date.");
      const band = wallet.publicKey;
      const band_profile = pda("band", band);
      const venue_profile = pda("venue", venue);
      const tour = pda("tour", band_profile, u32(tourId));
      const show = pda("show", tour, venue_profile, u32(date));
      const price = usdcPrice(read(data, "ticket_price"));
      const venueShare = integer(data, "venue_share", 1, 89);
      const capacity = integer(data, "capacity", 1, venueAccount.capacity);
      const instruction = capstoneInstruction("propose_show", { terms: {
        show_date: date, venue_time_zone: venueAccount.time_zone, online_minute: minute,
        utc_offsets: calendar.utcOffsets, price, capacity, venue_bps: venueShare * 100, band_bps: (90 - venueShare) * 100,
      } }, {
        band, band_profile, venue_profile, tour, show, ...actionFeeAccounts(config, band),
        pair_cooldown: pda("cooldown", band_profile, venue_profile), mint: config.mint,
        token_program: capstoneTokenProgram, vault: pda("vault", show), system_program,
      });
      const time = (value: number) => localTime(value, venueAccount.time_zone);
      setProposalDraft({ instruction, message: [
        `${venueAccount.name} · ${showDate(date)} · ${venueAccount.time_zone}`,
        `${capacity} tickets at ${amount(price)} each · ${Math.ceil(capacity * 0.6)} needed for the sales target`,
        `Band ${90 - venueShare}% · venue ${venueShare}% · Greenroom 10%`,
        `Book by ${time(calendar.bookingCutoff)} · reach sales target by ${time(calendar.targetCutoff)}`,
        `Online sales close ${time(calendar.onlineClose)} · attendance outcome from ${time(calendar.finalizeAt)}`,
      ] });
    });
  }

  const act = (label: string, action: Action, args?: Args) => {
    if (!wallet || !show || !config) return;
    void run(label, () => sendShowAction(wallet, config, show, action, args), action === "record_check_in" ? "Admit. Check-in confirmed on Solana." : undefined);
  };
  const cancel = async (packet?: string) => {
    if (!wallet || !show || !config) return;
    await run(packet ? "Confirm mutual cancellation" : "Prepare mutual cancellation", async () => {
      if (!packet) {
        const instructions = buildShowAction(config, show, wallet.publicKey, "cancel_show");
        const { transaction } = await prepareCapstone(wallet, instructions);
        setCancelPacket(encodePartial(transaction));
        return;
      }
      const signature = await finishCancelTransaction(config, show, wallet, decodePartial(packet));
      setCancelPacket("");
      return signature;
    });
  };

  function button(label: string, action: Action, args?: Args) {
    return <button type="button" className="btn outline" disabled={busy || (action === "fund_scan_budget" && !canSponsor)} onClick={() => act(label, action, args)}>{label}</button>;
  }

  function ownerActions(): ReactNode {
    if (!show || !wallet || !config) return null;
    const row = show.account;
    const state = showLifecycle(row);
    const band = row.band.equals(wallet.publicKey);
    const venue = row.venue.equals(wallet.publicKey);
    const door = row.door_staff.equals(wallet.publicKey);
    const close = Number(row.online_close.toString());
    const deadline = Number(row.target_cutoff.toString());
    const end = Number(row.show_end.toString());
    const finalize = Number(row.finalize_at.toString());
    const sales = (state === "on_sale" && now < deadline || state === "sales_confirmed") && now < close && row.sold < row.capacity;
    const maximum = Math.max(0, Math.min(10 - (buyerAddress ? 0 : purchase?.total_bought ?? 0), row.capacity - row.sold));
    const quantity = Number(ticketQuantity);
    const validQuantity = Number.isInteger(quantity) && quantity > 0 && quantity <= maximum;
    const buyer = purchase?.buyer;
    const scanned = row.scanned;
    const sold = row.sold;

    return <div className={styles.actions}>
      {!canSponsor && (sales || venue || door) && <p className="muted small" role="status">{sponsorAvailable === null ? "Checking the Solana processing wallet…" : "The processing wallet is unavailable. Sponsored purchases, scan-budget funding and check-ins can resume when it is back online."}</p>}
      {state === "proposed" && now < Number(row.expires_at.toString()) && venue && <>
        <form className={styles.actionForm} onSubmit={actionForm((data) => {
          void run("Accept show", () => sendShowAction(wallet, config, show, "accept_show",
            { doorStaff: new PublicKey(read(data, "door_staff")) }));
        })}>
          <Field label="Door staff wallet" name="door_staff" maxLength={44} defaultValue={walletKey} />
          <button className="btn primary" disabled={busy}>Accept and open sales</button>
        </form>
        {button("Decline proposal", "reject_show")}
      </>}
      {state === "proposed" && now >= Number(row.expires_at.toString()) && button("Expire unanswered proposal", "expire_show")}
      {sales && maximum > 0 && <form className={styles.actionForm} onSubmit={actionForm((data) => {
        void run("Buy tickets", () => sendShowAction(wallet, config, show, "buy_ticket", { quantity: integer(data, "tickets", 1, maximum) }));
      })}>
        <Field label="Tickets" name="tickets" type="number" min="1" max={maximum} value={ticketQuantity} onChange={(event) => setTicketQuantity(event.target.value)} />
        <button className="btn primary" disabled={busy || !canSponsor || !validQuantity}>Buy with USDC</button>
        {validQuantity && <p className={styles.formTotal}><b>{amount(BigInt(row.price.toString()) * BigInt(quantity) + 10_000n)}</b> total, including the 0.01 USDC action fee.</p>}
      </form>}
      {state === "on_sale" && (now >= deadline || sold >= Math.ceil(row.capacity * .6)) && button("Check sales target", "check_threshold")}
      {state === "sales_confirmed" && venue && !row.scan_budget_funded && now < Number(row.show_start.toString()) &&
        button(`Fund scan budget · ${amount(BigInt(row.capacity) * 10_000n)}`, "fund_scan_budget")}
      {state === "sales_confirmed" && (band || venue) && now >= end && now < finalize &&
        ((band && !row.band_confirmed) || (venue && !row.venue_confirmed)) && button("Confirm show was played", "confirm_played")}
      {state === "sales_confirmed" && now >= finalize && button("Finalize show outcome", "finalize_show")}
      {state === "played" && button("Settle artist, venue and Greenroom payout", "settle_show")}
      {(["cancelled", "settled"] as string[]).includes(state) && !row.vault_closed && row.outstanding.toString() === "0" &&
        button("Return unused vault and storage funds", "close_vault")}
      {(state === "cancelled" || state === "settled" || door) && <form className={styles.actionForm} onSubmit={actionForm((data) => {
        const value = String(data.get("buyer_wallet") || "").trim();
        try { setBuyerAddress(value ? new PublicKey(value).toBase58() : ""); }
        catch { setNotice({ label: "Find ticket purchases", text: "Enter a valid buyer wallet address.", error: true }); }
      })}>
        <Field label="Find purchases by buyer wallet" name="buyer_wallet" placeholder={walletKey} required={false} />
        <button className="btn outline" disabled={busy}>Find purchases</button>
      </form>}
      {purchase && <div className={styles.purchases}>
        <p className="muted small">Purchases for {purchase.buyer.toBase58()}</p>
        {purchase.entries.map((entry, purchaseIndex) => <div key={purchaseIndex} className={styles.item}>
          <b>Purchase {purchaseIndex + 1} · {entry.quantity} {entry.quantity === 1 ? "ticket" : "tickets"}</b>
          <p className="muted small">{amount(entry.principal)} principal{entry.refunded ? " · Refunded" : ""}</p>
          {state === "cancelled" && !entry.refunded && buyer &&
            button(`Refund ${amount(BigInt(entry.principal.toString()) - 10000n)}`, "refund_ticket", { buyer, purchaseIndex })}
          {state === "sales_confirmed" && door && buyer && row.scan_budget_funded && now >= Number(row.show_start.toString()) && now < finalize &&
            <div className={styles.ticketButtons}>{Array.from({ length: entry.quantity }, (_, ticketIndex) => {
              const scanned = (entry.scan_mask & (1 << ticketIndex)) !== 0;
              return <button type="button" key={ticketIndex} className="btn outline" disabled={busy || scanned || !canSponsor}
                onClick={() => act(`Check in ticket ${ticketIndex + 1}`, "record_check_in", { buyer, purchaseIndex, ticketIndex })}>
                {scanned ? `Ticket ${ticketIndex + 1} checked in` : `Check in ticket ${ticketIndex + 1}`}
              </button>;
            })}</div>}
        </div>)}
        {(state === "settled" || (state === "cancelled" && purchase.entries.every((entry) => entry.refunded))) && buyer &&
          button("Return ticket-account storage", "close_purchase", { buyer, storagePayer: purchase.storage_payer })}
      </div>}
      {(state === "on_sale" || state === "sales_confirmed") && now < end && (band || venue) &&
        <details className={styles.details}>
          <summary>Cancel together</summary>
          <p className="muted small">Both organizers sign the same transaction. Have the other wallet ready because the request expires quickly.</p>
          <button type="button" className="btn outline" disabled={busy} onClick={() => void cancel()}>Sign first and create request</button>
          <form onSubmit={actionForm((data) => void cancel(read(data, "signed_request")))} className={styles.form}>
            <label className={styles.field}>Signature request<textarea name="signed_request" value={cancelPacket} onChange={(event) => setCancelPacket(event.target.value)} required /></label>
            <div className={styles.toolbar}>
              <button type="button" className="btn outline" disabled={!cancelPacket} onClick={() => void navigator.clipboard.writeText(cancelPacket)}>Copy request</button>
              <button className="btn outline" disabled={busy || !cancelPacket}>Verify and add second signature</button>
            </div>
          </form>
        </details>}
      <p className="muted small">Recorded attendance {scanned} of {sold}. A successful action carries a 0.01 USDC fee. Solana network fees are separate.</p>
    </div>;
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <div>
        <h1>USDC ticket escrow</h1>
        <p className="muted">Book shows, hold ticket money in escrow, and verify refunds and payouts on Solana.</p>
      </div>
      <Link className="btn outline" href="/capstone/demo">Play the demo</Link>
      <WalletButton />
    </header>
    {notice && <section className={styles.notice} aria-live="polite" role={notice.error ? "alert" : "status"}>
      <strong>{notice.label}</strong><p>{notice.text}</p>
      {notice.signature && <p className={styles.signature}><code>{notice.signature}</code></p>}
    </section>}
    {loading && <p role="status">Reading the Solana escrow program…</p>}
    {loadError && <p role="alert" className={styles.notice}>Couldn’t load the program. {loadError}</p>}
    {!loading && !loadError && !config && <section className="card">
      <h2>Escrow setup is pending</h2>
      <p className="muted">This network needs an initialized Greenroom escrow program before it can accept USDC or tickets.</p>
      <p className={styles.signature}><strong>Configured program</strong> <code>{capstoneProgramId.toBase58()}</code></p>
      <button type="button" className="btn outline" onClick={() => void refresh()}>Check again</button>
    </section>}
    {config && <div className={styles.columns}>
      <section className="card">
        <h2>Shows</h2>
        {shows.length ? <label className={styles.field}>Select a show<select value={selected} onChange={(event) => {
          setSelected(event.target.value); setBuyerAddress(""); setTicketQuantity("1"); setPurchase(null); setCancelPacket(""); setNotice(null);
        }}>{shows.map((item) => <option value={item.publicKey.toBase58()} key={item.publicKey.toBase58()}>
          {showDate(item.account.show_date)} · {STATE[showLifecycle(item.account)]} · {item.publicKey.toBase58().slice(0, 8)}
        </option>)}</select></label> : <p className="muted">No shows have been proposed on this network.</p>}
        {show && <>
          <dl className={styles.facts}>
            <div><dt>Show date</dt><dd>{showDate(show.account.show_date)} · {show.account.venue_time_zone}</dd></div>
            <div><dt>Ticket price</dt><dd>{amount(show.account.price)}</dd></div>
            <div><dt>Tickets sold</dt><dd>{show.account.sold} of {show.account.capacity}</dd></div>
            <div><dt>Sales target</dt><dd>{Math.ceil(show.account.capacity * 0.6)} sales by {localTime(show.account.target_cutoff, show.account.venue_time_zone)}</dd></div>
            <div><dt>Online sales close</dt><dd>{localTime(show.account.online_close, show.account.venue_time_zone)}</dd></div>
            <div><dt>Outcome cutoff</dt><dd>{localTime(show.account.finalize_at, show.account.venue_time_zone)}</dd></div>
            <div><dt>Ticket funds held</dt><dd>{amount(show.account.outstanding)}</dd></div>
            <div><dt>Public payout</dt><dd>Band {90 - show.account.venue_bps / 100}% · venue {show.account.venue_bps / 100}% · Greenroom 10%</dd></div>
            <div><dt>Show account</dt><dd className={styles.signature}><code>{show.publicKey.toBase58()}</code></dd></div>
            {showLifecycle(show.account) === "proposed" && <div><dt>Venue must respond by</dt><dd>{localTime(show.account.expires_at, show.account.venue_time_zone)}</dd></div>}
            <div><dt>Confirmations</dt><dd>Band {show.account.band_confirmed ? "yes" : "pending"} · venue {show.account.venue_confirmed ? "yes" : "pending"}</dd></div>
          </dl>
          <p className="muted small">Up to 5% scanned means refunds. Above 5% through 70% requires both organizers. Above 70% requires either organizer.</p>
          {wallet ? ownerActions() : <p className="muted">Connect a wallet to act on this show.</p>}
        </>}
      </section>
      <section className="card">
        <h2>Organize a show</h2>
        {wallet ? <>
          <label className={styles.field}>Action<select value={profileTab} onChange={(event) => {
            setProfileTab(event.target.value as typeof profileTab); setProposalDraft(null);
          }}><option value="proposal">Propose a show</option><option value="band">Register a band</option>
            <option value="venue">Register a venue</option><option value="tour">Create a tour</option></select></label>
          {profileTab === "proposal" ? <form className={styles.form} onSubmit={actionForm((data) => void preview(data))}>
            <Field label="Registered venue wallet" name="venue_wallet" maxLength={44} />
            <Field label="Tour number (starts at 0)" name="tour_id" type="number" min="0" defaultValue="0" />
            <Field label="Show date" name="date" type="date" />
            <Field label="Ticket price in USDC" name="ticket_price" inputMode="decimal" placeholder="12.50" />
            <Field label="Ticket capacity" name="capacity" type="number" min="1" />
            <Field label="Venue payout percentage" name="venue_share" type="number" min="1" max="89" defaultValue="30" />
            <Field label="Online sales cutoff (venue time, defaults to 15:00)" name="online_close" type="time" required={false} />
            <button className="btn outline" disabled={busy}>Review terms</button>
          </form> : <form key={profileTab} className={styles.form} onSubmit={actionForm((data) => void sendProfile(profileTab, data, wallet))}>
            <Field label="Name" name="name" maxLength={32} />
            {profileTab === "band" && <Field label="Genre" name="genre" maxLength={16} />}
            {profileTab === "venue" && <>
              <Field label="City" name="city" maxLength={32} />
              <Field label="Latitude" name="latitude" type="number" step="any" min="-90" max="90" />
              <Field label="Longitude" name="longitude" type="number" step="any" min="-180" max="180" />
              <Field label="Venue capacity" name="capacity" type="number" min="1" />
              <p className="muted small">Greenroom uses the venue coordinates to resolve its time zone.</p>
            </>}
            {profileTab === "tour" && <>
              <Field label="Region" name="region" maxLength={16} /><Field label="First possible show date" name="from" type="date" />
              <Field label="Last possible show date" name="through" type="date" />
            </>}
            <button className="btn primary" disabled={busy}>{profileTab === "tour" ? "Create tour" : "Register profile"}</button>
          </form>}
          {proposalDraft && <div className={styles.details}>
            <h3>Review before signing</h3>
            {proposalDraft.message.map((line) => <p key={line}>{line}</p>)}
            <button type="button" className="btn primary" disabled={busy} onClick={() => void run("Propose show", async () => {
              const signature = await sendCapstone(wallet, [proposalDraft.instruction]);
              setProposalDraft(null);
              return signature;
            })}>Sign and send proposal</button>
          </div>}
        </> : <p className="muted">Connect your band or venue wallet. New organizers can register in this panel.</p>}
      </section>
    </div>}
    <section className="card">
      <h2>Professional payments</h2>
      <p className="muted">Fixed professional fees are separate from ticket escrow. Confidential USDC payouts run on Token-2022 confidential transfers and pass their tests locally. They are unavailable here because Solana devnet has its zero-knowledge proof program switched off. There is no public fallback.</p>
    </section>
  </main>;
}
