"use client";

import { useAnchorWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { useBandSession } from "./BandSession";
import { useCurrency, useMoney } from "./Currency";
import { useVenueDemo } from "./useVenueDemo";
import { CLUSTER, explorerUrl } from "@/lib/config";
import { fetchLiveTour } from "@/lib/chain-live";
import { KEEP_SOL, parseAddress, payouts, venuePayouts, type Payout } from "@/lib/funds";
import { getRun } from "@/lib/run";

/**
 * Funds: what the band (or venue) was paid, and a way to send it on. Ticket
 * money goes straight to the wallet when a show settles; withdrawing sends it
 * to any Solana wallet (a bank account comes with the full version). In the
 * demos nothing moves: the form shows what would happen.
 */
export function Funds({ mode }: { mode: "band-demo" | "venue-demo" | "wallet" }) {
  const fmt = useMoney();
  const { rates, currency } = useCurrency();
  const session = useBandSession();
  const venueDemo = useVenueDemo(mode === "venue-demo");
  const [list, setList] = useState<Payout[] | null>(null);
  const [owner, setOwner] = useState<string>("");
  const [balance, setBalance] = useState<number | null>(null); // lamports, own wallet only

  useEffect(() => {
    let alive = true;
    if (mode === "band-demo") {
      void getRun().then((r) => {
        if (!alive) return;
        setOwner(r?.band.name ?? "The demo band");
        setList(r ? payouts(r.shows, "band", "agents") : []);
      });
    } else if (mode === "wallet" && session.wallet) {
      setOwner(session.profile?.name ?? session.venue?.name ?? "Your wallet");
      // a venue wallet is paid the venue's share of its shows; a band wallet its tour's band share
      const venue = session.venue;
      const read = venue
        ? import("@solana/web3.js").then(({ PublicKey }) => venuePayouts(new PublicKey(session.wallet!), venue))
        : fetchLiveTour(session.wallet).then((t) => (t ? payouts(t.shows, "band", t.inApp ? "app" : "agents") : []));
      void read.then((l) => alive && setList(l)).catch(() => alive && setList([]));
      void import("@/lib/greenroom").then(async ({ balanceLamports }) => {
        const { PublicKey } = await import("@solana/web3.js");
        const b = await balanceLamports(new PublicKey(session.wallet!)).catch(() => null);
        if (alive) setBalance(b);
      });
    }
    return () => {
      alive = false;
    };
  }, [mode, session.wallet, session.profile, session.venue]);

  useEffect(() => {
    if (mode !== "venue-demo" || !venueDemo) return;
    setOwner(venueDemo.name);
    setList(payouts([venueDemo.show], "venue", "agents"));
  }, [mode, venueDemo]);

  const paid = (list ?? []).reduce((n, p) => n + p.euro, 0);
  return (
    <div style={{ maxWidth: 980 }}>
      <span className="eyebrow">{owner || " "}</span>
      <h1>Funds</h1>
      <p className="muted" style={{ maxWidth: 760 }}>
        Ticket money is paid straight to {mode === "venue-demo" ? "the venue's" : "your"} wallet when a show settles: no invoices, no waiting weeks for the door split.
        Send it on to any Solana wallet{mode === "wallet" ? "" : " (in the demo, nothing moves)"}.
      </p>

      <div className="stats">
        {mode === "wallet" ? (
          <div className="stat">
            <div className="label">In your wallet</div>
            <div className="value">{balance === null ? "…" : `${(balance / LAMPORTS_PER_SOL).toLocaleString("en", { maximumFractionDigits: 4 })} SOL`}</div>
            <div className="micro muted">
              {/* SOL is what the wallet holds; the picked currency is what it is worth */}
              {balance !== null && rates && currency !== "SOL" ? `≈ ${fmt((balance / LAMPORTS_PER_SOL) * rates.sol)} · ` : ""}devnet play money
            </div>
          </div>
        ) : (
          <div className="stat">
            <div className="label">Available</div>
            <div className="value">{list ? fmt(paid) : "…"}</div>
            <div className="micro muted">paid out at settlement, ready to withdraw</div>
          </div>
        )}
        {mode === "wallet" ? (
          <div className="stat">
            <div className="label">Paid out so far</div>
            <div className="value">{list ? fmt(paid) : "…"}</div>
            <div className="micro muted">
              {list ? `${list.length} played show${list.length === 1 ? "" : "s"}` : "reading the shows"}
            </div>
          </div>
        ) : (
          // the demo's money is all paid out already: the second number says where the last of it came from
          <div className="stat">
            <div className="label">Last payout</div>
            <div className="value">{list ? (list[0] ? fmt(list[0].euro) : "–") : "…"}</div>
            <div className="micro muted">
              {list ? (list[0] ? `${list[0].city}${list[0].venueName ? ` · ${list[0].venueName}` : ""} · ${list.length} played show${list.length === 1 ? "" : "s"}` : "no show played yet") : "reading the shows"}
            </div>
          </div>
        )}
      </div>

      <h2 style={{ margin: "24px 0 10px" }}>Payouts</h2>
      {list === null ? (
        <p className="muted small">Reading the played shows…</p>
      ) : list.length === 0 ? (
        <p className="muted small">No show has been played and paid out yet. Payouts appear here the moment a show settles.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Show</th>
              <th>Share</th>
              <th>Paid</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.show}>
                <td>
                  {p.city}
                  {p.venueName ? <span className="muted small"> · {p.venueName}</span> : null}
                </td>
                <td>{p.pct}%</td>
                <td>{fmt(p.euro)}</td>
                <td>
                  <a className="small" href={explorerUrl("address", p.show)} target="_blank" rel="noreferrer">
                    on Solana ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Withdraw mode={mode} availableEuro={paid} balanceLamports={balance} />
    </div>
  );
}

function Withdraw({ mode, availableEuro, balanceLamports }: { mode: "band-demo" | "venue-demo" | "wallet"; availableEuro: number; balanceLamports: number | null }) {
  const fmt = useMoney();
  const { rates } = useCurrency();
  const wallet = useAnchorWallet();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  const demo = mode !== "wallet";
  const address = parseAddress(to);
  const maxSol = balanceLamports === null ? 0 : Math.max(0, balanceLamports / LAMPORTS_PER_SOL - KEEP_SOL);
  const sol = Number(amount.replace(",", "."));
  const amountOk = demo || (Number.isFinite(sol) && sol > 0 && sol <= maxSol);

  const submit = async () => {
    setResult(null);
    if (!address) return setResult({ ok: false, text: "That is not a Solana wallet address." });
    if (demo) {
      const inSol = rates ? ` (about ${(availableEuro / rates.sol).toLocaleString("en", { maximumFractionDigits: 3 })} SOL)` : "";
      return setResult({
        ok: true,
        text: `Demo: ${fmt(availableEuro)}${inSol} would go to ${to.trim().slice(0, 4)}…${to.trim().slice(-4)} on Solana in one transaction. Nothing was sent: this is the demo's money.`,
      });
    }
    if (!wallet) return setResult({ ok: false, text: "Connect your wallet first." });
    if (!amountOk) return setResult({ ok: false, text: `Enter an amount up to ${maxSol.toLocaleString("en", { maximumFractionDigits: 4 })} SOL (a little stays for fees).` });
    setBusy(true);
    try {
      const { withdrawSol } = await import("@/lib/funds");
      const tx = await withdrawSol(wallet, address, sol);
      setResult({ ok: true, text: `Sent ${sol} SOL to ${to.trim().slice(0, 4)}…${to.trim().slice(-4)}.`, tx });
      setAmount("");
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message.slice(0, 200) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card withdraw" style={{ marginTop: 24 }} aria-label="Withdraw">
      <h2>Withdraw</h2>
      <div className="choices" role="radiogroup" aria-label="Where to">
        <label className="chip on">
          <input type="radio" name="dest" defaultChecked /> To a Solana wallet
        </label>
        <label className="chip disabled" title="Coming in the full version">
          <input type="radio" name="dest" disabled /> To a bank account <span className="micro muted">· full version</span>
        </label>
      </div>
      <label className="field">
        <span className="small muted">Solana wallet address</span>
        <input className="input wide-xl" value={to} onChange={(e) => setTo(e.target.value)} placeholder="e.g. 7xKX…AsU" spellCheck={false} autoComplete="off" aria-invalid={!!to && !address} />
      </label>
      {to && !address ? <p className="small warn">That is not a Solana wallet address.</p> : null}
      {demo ? (
        <p className="small">
          Amount: <b>all of it, {fmt(availableEuro)}</b>
        </p>
      ) : (
        <label className="field">
          <span className="small muted">Amount in SOL (up to {maxSol.toLocaleString("en", { maximumFractionDigits: 4 })})</span>
          <span className="row" style={{ gap: 8 }}>
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.5" style={{ width: 140 }} />
            <button type="button" className="btn outline small" onClick={() => setAmount(String(Math.floor(maxSol * 10_000) / 10_000))} disabled={!maxSol}>
              Max
            </button>
            {rates && Number.isFinite(sol) && sol > 0 ? <span className="small muted">≈ {fmt(sol * rates.sol)}</span> : null}
          </span>
        </label>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={submit} disabled={busy || !to || !address || !amountOk}>
          {busy ? "Approve in your wallet…" : "Withdraw"}
        </button>
      </div>
      {result ? (
        <p className={`small ${result.ok ? "good" : "bad"}`} style={{ marginTop: 10 }} role="status">
          {result.text}{" "}
          {result.tx ? (
            <a href={explorerUrl("tx", result.tx)} target="_blank" rel="noreferrer">
              view transaction ↗
            </a>
          ) : null}
        </p>
      ) : null}
      <p className="micro muted" style={{ marginTop: 10 }}>
        {demo
          ? "In the demo the form shows what would happen; with your own wallet it sends real devnet SOL."
          : `Sent on Solana ${CLUSTER} from your wallet, after you approve it there. Withdrawals to a bank account come with the full version.`}
      </p>
    </section>
  );
}
