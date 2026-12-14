"use client";

import { explorerUrl } from "@/lib/config";
import { tourById } from "@/lib/sim-tours";
import { logCsv, logHtml, totals } from "@/lib/tour-log";
import { SIM_BAND, type SimState } from "@/lib/tour-sim";
import styles from "./TourSimulation.module.css";

const CALLS = 12;
const short = (text: string) => `${text.slice(0, 4)}…${text.slice(-4)}`;
const Out = ({ kind, value, children }: { kind: "tx" | "address"; value: string; children: React.ReactNode }) =>
  <a href={explorerUrl(kind, value)} target="_blank" rel="noreferrer">{children} ↗</a>;

function save(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type })), anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Everything the tour did on Solana, as one file. */
export function LogButtons({ state, started }: { state: SimState; started: Date }) {
  const name = `soundcheck-foxes-${tourById(state.tour).title.replace(/\s+/g, "-")}-${started.toISOString().slice(0, 10)}`;
  return <>
    <button type="button" className="btn outline small" onClick={() => save(`${name}.html`, "text/html", logHtml(state, started))}>Download the log</button>
    <button type="button" className="btn outline small" onClick={() => save(`${name}.csv`, "text/csv", `\uFEFF${logCsv(state, started)}`)}>CSV</button>
  </>;
}

/** After the last show: the thank-you to Turbin3, and what the tour did under the hood. */
export function Encore({ state, started, recorded }: { state: SimState; started: Date; recorded: boolean }) {
  const { pass, cast } = state, tour = tourById(state.tour), all = totals(state);
  const played = state.stops.filter((stop) => stop.state === "paid"), crowd = played.reduce((sum, stop) => sum + stop.sold, 0);
  return <section id="encore" className={styles.encore} aria-labelledby="encore-heading">
    <div className={styles.passHolder} aria-hidden="true">
      <div className={styles.strap} />
      <div className={styles.pass}>
        <span className={styles.passTop}>Access all areas</span>
        <strong>Turbin3</strong>
        <span className={styles.passKind}>Backstage pass</span>
        <span className={styles.passBars}>{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</span>
        <span>{SIM_BAND.name}</span>
        <span>{tour.title}, {played.length} shows</span>
        <span>{crowd.toLocaleString("en-GB")} people</span>
        {pass && <code>{short(pass.mint)}</code>}
      </div>
    </div>
    <div className={styles.thanks}>
      <p className={styles.eyebrow}>Encore</p>
      <h3 id="encore-heading">Thank you, Turbin3</h3>
      <p className={styles.lead}>This tour is dedicated to you, for teaching us to build on Solana. Without your program there would be no escrow, no refunds and no Foxes on the road.</p>
      {pass && <p>
        {recorded ? "Whoever played this tour got a backstage pass in their wallet" : "Your backstage pass is in your wallet"}. There is only one of it: nobody can mint another, or edit what is written in it.
        Our thank-you is written on Solana in the same transaction. <Out kind="address" value={pass.mint}>See the pass</Out> <Out kind="tx" value={pass.signature}>Read the thank-you</Out>
      </p>}
      <h4>Under the hood</h4>
      <ul className={styles.hood}>
        <li><strong>{all.transactions}</strong> transactions</li>
        <li><strong>{all.instructions.toLocaleString("en-GB")}</strong> instructions</li>
        <li><strong>{all.signatures.toLocaleString("en-GB")}</strong> signatures</li>
        <li><strong>{(all.fees / 1e9).toFixed(4)}</strong> SOL in network fees</li>
        <li><strong>{state.money.inEscrow === 0 ? "0.00" : (state.money.inEscrow / 1e6).toFixed(2)}</strong> USDC left in escrow</li>
      </ul>
      <ul className={styles.calls} aria-label="Instructions used">{all.counts.slice(0, CALLS).map(([name, count]) => <li key={name}><code>{name}</code> {count.toLocaleString("en-GB")}</li>)}
        {all.counts.length > CALLS && <li>and {all.counts.length - CALLS} more kinds, all in the log</li>}</ul>
      <div className={styles.actions}>
        <LogButtons state={state} started={started} />
        {cast && <Out kind="address" value={cast.band}>The whole tour on Explorer</Out>}
      </div>
      <p className={styles.needs}>The log is one file with every transaction: what happened, its instructions, the fee, the slot and the Explorer link. It also adds up the money both ways.</p>
    </div>
  </section>;
}
