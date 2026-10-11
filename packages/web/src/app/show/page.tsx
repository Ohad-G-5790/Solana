"use client";

import { pollVisible } from "@/lib/poll";
import { useAnchorWallet, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Progress, StateBadge } from "@/components/ShowCard";
import { explorerUrl, FANS_PER_TICKET, POLL_MS } from "@/lib/config";
import { dayLabel, short, timeLeft, fans } from "@/lib/format";
import { ticketEuro, totalEuro, type Scale } from "@/lib/money";
import { useMoney } from "@/components/Currency";
import { buyTicket, chainTime, checkThreshold, fetchShow, fetchTicket, fetchTicketsForShow, refundTicket, stateName, type ShowAccount, type TicketAccount } from "@/lib/greenroom";
import { fetchLiveTour } from "@/lib/chain-live";
import { getRun, getWorld, type RunShow } from "@/lib/run";
import { WalletButton } from "@/components/WalletButton";
import { useDashboardHref } from "@/components/BandSession";
import { PLATFORM_LABEL } from "@greenroom/agents/platform";

export default function ShowPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <ShowView />
    </Suspense>
  );
}

function ShowView() {
  const dashboard = useDashboardHref();
  const address = useSearchParams().get("address") ?? "";
  const wallet = useAnchorWallet();
  const { publicKey } = useWallet();
  const [acct, setAcct] = useState<ShowAccount | null | undefined>(undefined);
  const [run, setRun] = useState<RunShow | null>(null);
  const [others, setOthers] = useState<RunShow[]>([]);
  const [venueName, setVenueName] = useState<string | null>(null);
  /** found in a band's live tour booked in the dashboard (else the agents priced it): what its lamports stand for */
  const [live, setLive] = useState(false);
  const scale: Scale = live ? "app" : "agents";
  const fmt = useMoney();
  const [tickets, setTickets] = useState<{ publicKey: PublicKey; account: TicketAccount }[]>([]);
  const [mine, setMine] = useState<TicketAccount | null>(null);
  const [now, setNow] = useState(0); // set from the chain clock on first poll
  // the box keeps what is typed; the purchase uses it clamped to 1–10
  const [qtyText, setQtyText] = useState("1");
  const qty = Math.max(1, Math.min(10, Math.floor(Number(qtyText)) || 1));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string; network?: boolean } | null>(null);
  /** The show as the recording has it: what the page shows when the chain has no account (or does not answer). */
  const [recorded, setRecorded] = useState<RunShow | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void getRun().then((r) => alive && setRecorded(r?.shows.find((s) => s.show === address) ?? null));
    return () => {
      alive = false;
    };
  }, [address]);

  const reload = async () => {
    let valid = !!address;
    try {
      if (address) new PublicKey(address);
    } catch {
      valid = false;
    }
    if (!valid) {
      setMsg({ ok: false, text: "This link does not point to a show" });
      setAcct(null);
      return;
    }
    try {
      const a = await fetchShow(address);
      setAcct(a);
      // each part on its own: a refused ticket list must not stop the clock or the fan's own ticket
      await Promise.all([
        fetchTicketsForShow(address).then(setTickets, () => undefined),
        publicKey ? fetchTicket(address, publicKey).then(setMine, () => undefined) : Promise.resolve(),
        chainTime().then(setNow, () => setNow((n) => n || Math.floor(Date.now() / 1000))),
      ]);
      // a good poll clears an earlier network error
      setMsg((m) => (m && !m.ok && m.network ? null : m));
    } catch (e) {
      setMsg({ ok: false, network: true, text: `Could not reach the network (${(e as Error).message.slice(0, 100)}); retrying` });
      setAcct((a) => (a === undefined ? null : a));
    }
  };

  useEffect(() => {
    void reload();
    const stopPoll = pollVisible(reload, POLL_MS);
    // count seconds only once the chain clock is known (0 means "not yet")
    const tick = setInterval(() => setNow((n) => (n ? n + 1 : 0)), 1000);
    return () => {
      stopPoll();
      clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, publicKey?.toBase58()]);

  // City, venue and day: from the recorded run, else from the tour of the show's own band on chain.
  const bandAuthority = acct?.bandAuthority.toBase58();
  useEffect(() => {
    if (!bandAuthority) return;
    let alive = true;
    void getRun().then(async (r) => {
      let me = r?.shows.find((s) => s.show === address) ?? null;
      let all = r?.shows ?? [];
      if (!me) {
        try {
          const live = await fetchLiveTour(bandAuthority);
          me = live?.shows.find((s) => s.show === address) ?? null;
          if (live) all = live.shows;
          // the dashboard's price scale only for tours booked in it
          if (me && alive && live?.inApp) setLive(true);
        } catch {
          /* chain unreachable: the page still shows the account */
        }
      }
      if (!alive) return;
      setRun(me);
      setOthers(all);
      if (me) void getWorld().then((w) => alive && setVenueName(w.venues.find((v) => v.id === me.venue)?.name ?? me.venueName ?? null));
    });
    return () => {
      alive = false;
    };
  }, [address, bandAuthority]);

  if (acct === undefined) return <p className="muted">Loading…</p>;
  if (acct === null) {
    if (recorded === undefined) return <p className="muted">Loading…</p>;
    if (recorded) return <RecordedShow show={recorded} network={!!msg?.network} />;
    return (
      <div className="card" style={{ maxWidth: 640 }}>
        <h1>This show is not available</h1>
        <p className="muted" style={{ marginTop: 8 }}>
          {msg?.network
            ? "Devnet is not answering right now; this page tries again by itself."
            : "The link may be incomplete, or the venue declined this show, which removes it."}
        </p>
        <div className="row" style={{ marginTop: 16 }}>
          <Link href={dashboard} className="btn primary">
            ← Back to the tour
          </Link>
          <Link href="/" className="btn outline">
            Main page
          </Link>
        </div>
      </div>
    );
  }

  const state = stateName(acct.state);
  const isBand = !!publicKey && publicKey.equals(acct.bandAuthority);
  const required = Math.ceil((acct.capacity * acct.thresholdBps) / 10_000);
  const act = async (label: string, fn: () => Promise<string>) => {
    if (!wallet) return;
    setBusy(true);
    setMsg(null);
    try {
      const tx = await fn();
      setMsg({ ok: true, text: `${label} confirmed`, tx });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message.slice(0, 200) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="small">
        {/* the band goes back to its tour; a fan who came with a link learns what Greenroom is */}
        {isBand ? <Link href={dashboard}>← Your tour</Link> : <Link href="/">What is Greenroom? →</Link>}
      </p>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", marginTop: 8 }}>
        <div>
          <h1>{run?.city ?? "Show"}</h1>
          <p className="muted">
            {run ? `${venueName ?? run.venueName ?? run.venue.replace(/-/g, " ")} · ${dayLabel(run.day)} · ` : ""}
            <a href={explorerUrl("address", address)} target="_blank" rel="noreferrer">
              on Solana ↗
            </a>
          </p>
        </div>
        <StateBadge state={state} />
      </div>
      {run?.replaces || run?.replacedBy ? (
        <p className="small" style={{ marginTop: 8 }}>
          {run.replaces ? (
            <>
              Replacement for the cancelled{" "}
              <Link href={`/show?address=${run.replaces}`}>{others.find((s) => s.show === run.replaces)?.city ?? "show"}</Link> date, approved by the band.
            </>
          ) : null}
          {run.replacedBy ? (
            <>
              This date was replaced by <Link href={`/show?address=${run.replacedBy}`}>{others.find((s) => s.show === run.replacedBy)?.city ?? "another show"}</Link>.
            </>
          ) : null}
        </p>
      ) : null}

      <div className="card" style={{ marginTop: 16 }}>
        <Progress sold={acct.ticketsSold} capacity={acct.capacity} thresholdBps={acct.thresholdBps} state={state} />
        <div className="stats" style={{ margin: "12px 0 0" }}>
          <div className="stat">
            <div className="label">Fans</div>
            <div className="value">
              {fans(acct.ticketsSold)} <span className="muted small">/ {fans(acct.capacity)}</span>
            </div>
          </div>
          <div className="stat">
            <div className="label">Ticket target</div>
            <div className="value">
              {fans(required)} <span className="muted small">fans ({acct.thresholdBps / 100}%)</span>
            </div>
          </div>
          <div className="stat">
            <div className="label">Sales close in</div>
            <div className="value">{timeLeft(Number(acct.thresholdDeadline), now)}</div>
          </div>
          <div className="stat">
            <div className="label">Show in</div>
            <div className="value">{timeLeft(Number(acct.date), now)}</div>
          </div>
          <div className="stat">
            <div className="label">Ticket per fan</div>
            <div className="value">{fmt(ticketEuro(acct.ticketPriceLamports, scale))}</div>
          </div>
          <div className="stat">
            <div className="label">Ticket money held</div>
            <div className="value">{fmt(totalEuro(acct.escrowLamports, scale))}</div>
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>
          Who gets the ticket money: band {acct.bandBps / 100}% · venue {acct.venueBps / 100}%
          {acct.payees.map((p) => ` · ${p.label} ${p.bps / 100}%`).join("")}
          {acct.payees.some((p) => p.label === PLATFORM_LABEL) ? " (only if the show is played)" : ""}
        </p>
      </div>

      {isBand ? (
        <div className="card" style={{ marginTop: 12 }}>
          <h3>Your show</h3>
          <p className="small muted" style={{ marginTop: 6 }}>
            {state === "proposed"
              ? "Waiting for the venue to sign; it answers within about 10 minutes."
              : state === "onSale"
                ? `Fans are buying. ${fans(Math.max(0, required - acct.ticketsSold))} more fans and the show goes ahead. Share this page: fans buy their tickets here.`
                : state === "confirmed"
                  ? "It goes ahead. Ticket money is paid out to you, the venue and your crew after the show."
                  : state === "cancelled"
                    ? "It missed its target, so it is cancelled and every fan gets their money back automatically."
                    : "Played and paid out."}
          </p>
          {state === "onSale" || state === "confirmed" ? (
            <button
              className="btn outline small"
              style={{ marginTop: 10 }}
              onClick={() => void navigator.clipboard?.writeText(window.location.href).then(() => setMsg({ ok: true, text: "Link copied: send it to your fans" }))}
            >
              Copy link for fans
            </button>
          ) : null}
          {msg ? <p className="small" style={{ marginTop: 8, color: msg.ok ? "var(--accent)" : "var(--negative)" }}>{msg.text}</p> : null}
        </div>
      ) : (
      <div className="card" style={{ marginTop: 12 }}>
        <h3>Your ticket</h3>
        {!wallet ? (
          <p className="muted small" style={{ marginTop: 6 }}>
            Connect a wallet (devnet) to buy a ticket. The money is held until the show; if it is cancelled you get it back automatically.
          </p>
        ) : null}
        {!wallet ? (
          <div style={{ marginTop: 10 }}>
            <WalletButton>Connect wallet</WalletButton>
          </div>
        ) : mine ? (
          <div style={{ marginTop: 8 }}>
            <p className="small">
              You hold <b>{mine.quantity}</b> ticket{mine.quantity > 1 ? "s" : ""} for {fans(mine.quantity)} fans ({fmt(totalEuro(mine.amountLamports, scale))}){mine.refunded ? " · refunded" : ""}. One wallet holds one
              ticket purchase per show.
            </p>
            {state === "cancelled" && !mine.refunded ? (
              <button className="btn primary" style={{ marginTop: 10 }} disabled={busy} onClick={() => act("Refund", () => refundTicket(wallet, address, publicKey!))}>
                Claim refund
              </button>
            ) : null}
          </div>
        ) : state === "onSale" || state === "confirmed" ? (
          <div className="row" style={{ marginTop: 10 }}>
            <input className="input" type="number" min={1} max={10} value={qtyText} aria-label={`Tickets on chain (${FANS_PER_TICKET} fans each)`} onChange={(e) => setQtyText(e.target.value)} onBlur={() => setQtyText(String(qty))} />
            <button className="btn primary" disabled={busy} onClick={() => act("Purchase", () => buyTicket(wallet, address, qty))}>
              Buy for {fans(qty)} fans · {fmt(totalEuro(Number(acct.ticketPriceLamports) * qty, scale))}
            </button>
            {/* the price above is per fan; a purchase on chain is a block of fans */}
            <span className="micro muted">
              The box counts tickets on chain; in this demo each one stands for {FANS_PER_TICKET} fans at {fmt(ticketEuro(acct.ticketPriceLamports, scale))} a fan.
            </span>
          </div>
        ) : (
          <p className="muted small" style={{ marginTop: 6 }}>
            Sales are closed for this show.
          </p>
        )}
        {wallet && state === "onSale" && now >= Number(acct.thresholdDeadline) ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            Sales have closed and nobody has settled it yet:{" "}
            <button className="btn outline" disabled={busy} onClick={() => act("Threshold check", () => checkThreshold(wallet, address))}>
              check the result now
            </button>
          </p>
        ) : null}
        {msg ? (
          <p className="small" style={{ marginTop: 10, color: msg.ok ? "var(--accent)" : "var(--negative)" }}>
            {msg.text}{" "}
            {msg.tx ? (
              <a href={explorerUrl("tx", msg.tx)} target="_blank" rel="noreferrer">
                view transaction ↗
              </a>
            ) : null}
          </p>
        ) : null}
      </div>
      )}

      {tickets.length === 0 ? (
        <p className="small muted" style={{ marginTop: 20 }}>
          {acct.ticketsSold > 0
            ? "The list of purchases has not loaded from devnet yet; the totals above are current."
            : state === "proposed"
              ? "Ticket sales open once the venue signs."
              : state === "onSale" || state === "confirmed"
                ? "No purchases yet. They appear here as fans buy."
                : "No ticket purchases."}
        </p>
      ) : (
        <>
      <h2 style={{ margin: "20px 0 10px" }}>{live ? `Ticket purchases (${tickets.length})` : `Tickets (${tickets.length})`}</h2>
      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Fan</th>
            <th>{live ? "Fans" : "Qty"}</th>
            <th>Paid</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {tickets.slice(0, 50).map((t) => (
            <tr key={t.publicKey.toBase58()}>
              <td>
                <a className="mono" href={explorerUrl("address", t.account.buyer.toBase58())} target="_blank" rel="noreferrer">
                  {short(t.account.buyer.toBase58(), 6)}
                </a>
              </td>
              <td>{live ? fans(t.account.quantity) : t.account.quantity}</td>
              <td>{fmt(totalEuro(t.account.amountLamports, scale))}</td>
              <td className="muted small">{t.account.refunded ? "refunded" : state === "settled" ? "attended" : state === "cancelled" ? "being refunded" : "held until the show"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
        </>
      )}
    </div>
  );
}

/** A show from the recording, when the chain has no account for it: city, venue, day, fans and how it ended. */
function RecordedShow({ show, network }: { show: RunShow; network: boolean }) {
  const dashboard = useDashboardHref();
  const required = Math.ceil((show.capacity * (show.thresholdBps ?? 5000)) / 10_000);
  const outcome: Record<string, string> = {
    settled: "Played and paid out: band, venue and crew got their shares automatically.",
    cancelled: "Missed its ticket target: every fan was refunded automatically.",
    confirmed: "Reached its ticket target: the show goes ahead.",
    onSale: "Tickets were on sale.",
    proposed: "Waiting for the venue to sign.",
    rejected: "The venue declined this date.",
  };
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <p className="small">
        <Link href={dashboard}>← Back to the tour</Link>
      </p>
      <h1 style={{ marginTop: 8 }}>{show.city}</h1>
      <p className="muted">
        {show.venueName ?? show.venue} · {dayLabel(show.day)}
      </p>
      <div className="stats">
        <div className="stat">
          <div className="label">Fans</div>
          <div className="value">
            {fans(show.ticketsSold)} of {fans(show.capacity)}
          </div>
        </div>
        <div className="stat">
          <div className="label">Ticket target</div>
          <div className="value">{fans(required)}</div>
        </div>
      </div>
      <p>{outcome[show.state] ?? show.state}</p>
      <p className="small muted" style={{ marginTop: 10 }}>
        {network ? "Devnet is not answering right now, so this is the recording of the show." : "From the recording of this tour; the show's account is no longer on devnet."}
      </p>
    </div>
  );
}
