"use client";

import { useAnchorWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { BASE_PATH, explorerUrl } from "@/lib/config";
import { glide } from "@/lib/motion";
import { NOTHING_YET } from "@/lib/temp-wallets";
import { tourById, tourKm, type Tour, type TourId } from "@/lib/sim-tours";
import { totals } from "@/lib/tour-log";
import { canFund, hasLeftovers, recoverTour, runTour, simFunds, type Funds } from "@/lib/tour-sim-run";
import {
  ACTS, CHOICE_MS, dayText, driveText, emptySim, onRoute, reduce, SIM_BAND, SIM_CAPACITY, usdcText,
  type ActId, type Choice, type RecordedRun, type SimEvent, type SimState, type SimStop, type StopState,
} from "@/lib/tour-sim";
import { noWindow } from "@/lib/wallets";
import { ChargeWallet } from "./ChargeWallet";
import { Encore, LogButtons } from "./TourEncore";
import { TourMap } from "./TourMap";
import { TourPicker, TourPreview } from "./TourPicker";
import { WalletButton } from "./WalletButton";
import styles from "./TourSimulation.module.css";

type Mode = "idle" | "live" | "recorded";
const PROGRAM = "69kLrcyf35o7bCpMxTQXLUVA3DrNWjBrFiYGNVcrkDM2";

const lent = ({ budget }: Tour) => `${budget.usdc / 1e6} test USDC and ${budget.lamports / 1e9} test SOL`;
const storyOf = (tour: Tour): Record<ActId, string> => ({
  fund: `Approve one transaction in your wallet. It lends the band ${lent(tour)}, and most of it comes back. No window? ${noWindow("your wallet")}`,
  book: `${tour.route.length} clubs say yes. Each booking is an agreement on Solana: the price, the split and the tickets it has to sell.`,
  sell: `Fifteen fan wallets buy for themselves and their friends, ${tour.price / 1e6} USDC a ticket. The money waits in escrow, where nobody can touch it.`,
  deadline: "Two months before each show, the program checks the target. Enough tickets and the show is on. Too few and it's cancelled.",
  reroute: "Every fan of a cancelled show gets refunded. Now the van has a gap in its route.",
  tour: "Doors open, tickets get scanned, both sides confirm, and escrow pays: band 60%, venue 30%, Greenroom 10%.",
  return: "The records close, and what's left goes back to your wallet. One more thing is on its way there too.",
  done: "",
});
const STATE: Record<StopState, string> = {
  planned: "Booking", selling: "On sale", confirmed: "It's on", missed: "Cancelled", refunded: "Refunded", doors: "Doors open", paid: "Played", unplayed: "Not played",
};
const short = (text: string) => `${text.slice(0, 4)}…${text.slice(-4)}`;
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const stopwatch = () => {
  const start = performance.now();
  return () => performance.now() - start;
};
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); }, { once: true });
});

function story(state: SimState, recorded: boolean): string {
  if (state.note) return state.note;
  if (state.act === "fund" && recorded) return "One approval in the wallet lends the band its whole budget. Most of it comes back.";
  if (state.act === "reroute" && state.choice) {
    const stop = state.stops.find(({ id }) => id === state.choice!.stop);
    if (stop) return `${stop.city} sold ${stop.sold} of the ${stop.target} tickets it needed. Every fan gets refunded. Where should the van go instead?`;
  }
  if (state.act === "done") {
    const played = state.stops.filter((stop) => stop.state === "paid");
    return `${played.length} shows played for ${played.reduce((sum, stop) => sum + stop.sold, 0).toLocaleString("en-GB")} people. Nobody had to trust anybody with the money.`;
  }
  return state.act ? storyOf(tourById(state.tour))[state.act] : "";
}

/** Part two of the capstone demo: a whole tour, with real devnet transactions, on a map. */
export function TourSimulation({ invite }: { invite: boolean }) {
  const wallet = useAnchorWallet();
  const [state, dispatch] = useReducer((current: SimState, event: SimEvent | { type: "reset"; tour: TourId }) => (event.type === "reset" ? emptySim(event.tour) : reduce(current, event)), undefined, () => emptySim());
  const [tourId, setTourId] = useState<TourId>("eight");
  const [startedAt, setStartedAt] = useState(() => new Date(0));
  const tour = tourById(tourId);
  const [mode, setMode] = useState<Mode>("idle");
  const [running, setRunning] = useState(false);
  const [funds, setFunds] = useState<Funds | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leftovers, setLeftovers] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [returning, setReturning] = useState(false);
  const [recordedAt, setRecordedAt] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [choiceEnds, setChoiceEnds] = useState(0);
  const bandPicks = useRef(false);
  const pick = useRef<((option: string) => void) | null>(null);
  const replay = useRef<AbortController | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const section = useRef<HTMLElement | null>(null);

  const address = wallet?.publicKey.toBase58();
  const latest = useRef(address); // an answer about the account the visitor has switched away from says nothing
  const check = useCallback(async () => {
    if (!address) return;
    const key = new PublicKey(address);
    const left = await hasLeftovers(key);
    if (latest.current !== address) return;
    setLeftovers(left);
    try {
      const held = await simFunds(key);
      if (latest.current === address) setFunds(held);
    } catch (error) {
      if (latest.current === address) setProblem(`Couldn't read this wallet's devnet balances. ${reason(error)}`);
    }
  }, [address]);
  useEffect(() => {
    latest.current = address;
    setProblem(null);
    setFunds(null);
    setLeftovers(false);
    void check();
  }, [address, check]);
  useEffect(() => () => replay.current?.abort(), []);

  // part one just finished: show what comes next
  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(() => section.current?.scrollIntoView({ block: "center", behavior: glide() }), 1_500);
    return () => clearTimeout(timer);
  }, [invite]);

  // the stage is as tall as the screen once the shows are on it: bring it into view then
  const onStage = state.stops.length > 0;
  useEffect(() => { if (onStage) stage.current?.scrollIntoView({ block: "start", behavior: glide() }); }, [onStage]);

  // leaving mid-run strands the temporary wallets until the viewer comes back, so the browser asks first
  useEffect(() => {
    if (!running || mode !== "live") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running, mode]);

  function begin(next: Mode) {
    replay.current?.abort();
    dispatch({ type: "reset", tour: tourId });
    bandPicks.current = false;
    setStartedAt(new Date());
    setProblem(null);
    setNotice(null);
    setFocus(null);
    setMode(next);
    setRunning(true);
  }

  async function play() {
    if (!wallet || running) return;
    begin("live");
    try {
      await runTour(wallet, tour, {
        report: dispatch,
        slow: setSlow,
        choose: (choice: Choice) => new Promise((resolve) => {
          const fallback = choice.options.find(({ recommended }) => recommended) ?? choice.options[0];
          const timer = setTimeout(() => settle(fallback.id), bandPicks.current ? 1_800 : choice.ms);
          const settle = (option: string) => { clearTimeout(timer); pick.current = null; setFocus(null); resolve(option); };
          pick.current = settle;
          setChoiceEnds(bandPicks.current ? 0 : Date.now() + choice.ms);
        }),
      });
    } catch (error) {
      setProblem(reason(error));
    } finally {
      pick.current = null;
      setRunning(false);
      void check();
    }
  }

  async function watch() {
    if (running) return;
    begin("recorded");
    const control = new AbortController();
    replay.current = control;
    try {
      const response = await fetch(`${BASE_PATH}/tour-runs/${tourId}.json`, { signal: control.signal });
      if (!response.ok) throw new Error("The recorded run did not load.");
      const run = await response.json() as RecordedRun;
      setStartedAt(new Date(run.recordedAt));
      setRecordedAt(new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(new Date(run.recordedAt)));
      const elapsed = stopwatch();
      for (const [ms, event] of run.events) {
        const wait = ms - elapsed();
        if (wait > 0) await sleep(wait, control.signal);
        if (event.type === "choice") setChoiceEnds(0);
        dispatch(event);
      }
    } catch (error) {
      if ((error as { name?: string }).name === "AbortError") return;
      setProblem(reason(error));
    }
    setRunning(false);
  }

  function stopReplay() {
    replay.current?.abort();
    setRunning(false);
    setMode("idle");
    dispatch({ type: "reset", tour: tourId });
  }

  /** Another tour on the picker: a finished one makes room for its preview. */
  function choose(next: TourId) {
    setTourId(next);
    setMode("idle");
    setProblem(null);
    dispatch({ type: "reset", tour: next });
  }

  function letBandPick() {
    const { choice } = state;
    bandPicks.current = true;
    if (choice) pick.current?.((choice.options.find(({ recommended }) => recommended) ?? choice.options[0]).id);
  }

  async function recover() {
    if (!wallet || returning) return;
    setReturning(true);
    setProblem(null);
    setNotice("Closing the stopped tour and sending everything back…");
    try {
      const back = await recoverTour(wallet.publicKey);
      setNotice(back.usdc || back.lamports ? `${usdcText(back.usdc)} and ${(back.lamports / 1e9).toFixed(3)} SOL are back in your wallet.` : back.waiting ? NOTHING_YET : "There was nothing left to return.");
    } catch (error) {
      setNotice(null);
      setProblem(`Couldn't return the funds yet. Try again in a minute. ${reason(error)}`);
    } finally {
      setReturning(false);
    }
    void check();
  }

  const act = ACTS.findIndex(({ id }) => id === state.act);
  const ready = !!funds && canFund(funds, tour), canPlay = !!wallet && ready && !running && !returning;
  const recorded = mode === "recorded";
  const started = mode !== "idle";

  return <section id="tour" ref={section} className={styles.tour} aria-labelledby="tour-heading">
    <div className={`${styles.intro} ${invite ? styles.invite : ""}`}>
      <div className={styles.pitch}>
        <p className={styles.eyebrow}>{invite ? "Every step worked. Ready for the big one?" : "Part 2 · the whole tour"}</p>
        <h2 id="tour-heading">Simulate a whole tour</h2>
        <p className={styles.lead}>
          {SIM_BAND.name} want to tour Europe. Every club holds {SIM_CAPACITY} people, and a show only happens if enough fans buy.
          Some won&apos;t make it. When one falls through, you decide where the van goes next.
        </p>
      </div>
      <TourPicker tour={tourId} disabled={running} onPick={choose} />
      <div className={started ? styles.controls : styles.preview}>
        {!started && <TourPreview tour={tourId} />}
        <div className={styles.start}>
          <div className={styles.actions}>
            {wallet
              ? <button type="button" className={`btn ${leftovers && !running ? "outline" : "primary"} ${styles.play}`} disabled={!canPlay} onClick={() => void play()}>
                {running && !recorded ? "On tour…" : state.act === "done" ? "▶ Play it again" : "▶ Start the tour"}
              </button>
              : <WalletButton />}
            {recorded && running
              ? <button type="button" className="btn outline" onClick={stopReplay}>Stop the recording</button>
              : <button type="button" className="btn outline" disabled={running} onClick={() => void watch()}>Watch a recorded tour</button>}
            {wallet && leftovers && !running && !problem && <button type="button" className="btn primary" disabled={returning} onClick={() => void recover()}>Return leftover funds</button>}
          </div>
          {wallet && leftovers && !running && !returning && !problem && <p className={styles.waiting}>A stopped tour may still hold test money of yours. It is safe: press “Return leftover funds”.</p>}
          <p className={styles.needs}>
            {wallet && funds && !ready
              ? <>Your wallet has {(funds.sol / 1e9).toFixed(2)} SOL and {usdcText(funds.usdc)} on devnet. This tour borrows {lent(tour)}. <Link href="/start?role=play">Get free test money</Link></>
              : <>It borrows {lent(tour)}. About 90% of it comes back. <Link href="/start?role=play">New here? Set up in 5 minutes</Link></>}
          </p>
          {!running && <ChargeWallet address={address} low={!!wallet && !!funds && !ready} usdc={!funds ? "unknown" : funds.usdc < tour.budget.usdc ? "missing" : "enough"} onReturn={check} />}
        </div>
      </div>
      <aside className={styles.rules} aria-label="Simulation rules">
        <h3>Just for this simulation</h3>
        <ul>
          <li><strong>Lower fees.</strong> 0.0001 USDC an action. The real fee is 0.01 USDC.</li>
          <li><strong>Easier targets.</strong> 50–60% of the tickets. The real rule is 60%.</li>
          <li><strong>Faster clock.</strong> Months pass in seconds, and replacement shows skip the three-month booking rule.</li>
          <li><strong>Any wallet pays the SOL.</strong> Here it&apos;s the band&apos;s. In the real escrow only Greenroom&apos;s processing wallet can.</li>
        </ul>
        <p>It runs on <a href={explorerUrl("address", PROGRAM)} target="_blank" rel="noreferrer">a separate copy of the program</a>, so the real escrow keeps its normal rules. The band, clubs and fans are invented, and the money is devnet test money.</p>
      </aside>
    </div>

    {problem && <div className={styles.problem} role="alert">
      <p>{problem}</p>
      {leftovers && <>
        <p>Your funds are safe. Get them back with one click.</p>
        <button type="button" className="btn primary" onClick={() => void recover()}>Return leftover funds</button>
      </>}
    </div>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}

    {started && <div ref={stage} className={styles.stage}>
      <ol className={styles.acts} aria-label="Progress">
        {ACTS.slice(0, -1).map(({ id, short: name }, index) =>
          <li key={id} className={index < act ? styles.actDone : index === act ? styles.actNow : ""} aria-current={index === act ? "step" : undefined}>{name}</li>)}
      </ol>
      <div className={styles.headline} aria-live="polite">
        <h3>{act >= 0 ? ACTS[act].title : "Loading the recording"}</h3>
        <p>{story(state, recorded)}</p>
        {slow && running && <p className={styles.slow}>Devnet is slow right now. Still trying, and your money is safe.</p>}
        {recorded && <span className={styles.badge}>Recorded on devnet{recordedAt && `, ${recordedAt}`}</span>}
      </div>

      <div className={styles.board}>
        <div className={`${styles.mapBox} ${state.act === "done" ? styles.mapAbove : ""}`}>
          <TourMap state={state} focus={focus} />
          {state.choice && !(state.choice.chosen && state.act !== "reroute") && <Reroute key={state.choice.stop} choice={state.choice} ends={choiceEnds} recorded={recorded}
            onPick={(option) => pick.current?.(option)} onFocus={setFocus} onBandPicks={letBandPick} />}
          {state.act === "done" && <Finale state={state} recorded={recorded} />}
        </div>
        <Shows state={state} />
      </div>

      <dl className={styles.money}>
        <div className={styles.escrow}><dt>In escrow</dt><dd>{usdcText(state.money.inEscrow)}</dd></div>
        <div><dt>Refunded to fans</dt><dd>{usdcText(state.money.refunded)}</dd></div>
        <div><dt>Paid to the band</dt><dd>{usdcText(state.money.band)}</dd></div>
        <div><dt>Paid to venues</dt><dd>{usdcText(state.money.venues)}</dd></div>
        <div><dt>Paid to Greenroom</dt><dd>{usdcText(state.money.greenroom)}</dd></div>
      </dl>

      <Receipts state={state} started={startedAt} />
    </div>}
    {state.act === "done" && <Encore state={state} started={startedAt} recorded={recorded} />}
  </section>;
}

function Shows({ state }: { state: SimState }) {
  const size = tourById(state.tour).route.length, Item = size > 12 ? Tile : Show;
  return <ol className={`${size > 12 ? styles.tiles : styles.shows} ${size > 24 ? styles.tilesMany : ""}`} aria-label="The tour's shows">
    {state.stops.map((stop) => <Item key={stop.id} stop={stop} active={stop.id === state.choice?.stop || (state.act === "tour" && stop.id === state.van.to)} />)}
  </ol>;
}

function Show({ stop, active }: { stop: SimStop; active: boolean }) {
  const off = stop.state === "missed" || stop.state === "refunded", full = stop.sold >= stop.capacity;
  return <li className={`${styles.show} ${off ? styles.showOff : ""} ${active ? styles.showActive : ""} ${stop.replaces ? styles.showNew : ""}`}>
    <span className={styles.date}>{dayText(stop.date)}</span>
    <p className={styles.showName}><strong>{stop.city}</strong><span>{stop.replaces ? `was ${stop.replaces}` : stop.venue}</span></p>
    <div className={styles.sales}>
      <div className={styles.bar} role="img" aria-label={`${stop.sold} of ${stop.capacity} tickets sold, needs ${stop.target}`}>
        <span className={off ? styles.barOff : stop.sold >= stop.target ? styles.barWon : styles.barSold} style={{ width: `${(stop.sold / stop.capacity) * 100}%` }} />
        <i style={{ left: `${(stop.target / stop.capacity) * 100}%` }} />
      </div>
      <p><strong>{stop.sold}</strong> sold, needs {stop.target}</p>
    </div>
    <span className={`${styles.state} ${styles[`state_${stop.state}`] ?? ""}`}>{full && !off && stop.state !== "paid" && stop.state !== "doors" ? "Sold out!" : STATE[stop.state]}</span>
  </li>;
}

/** A show on a long tour, small enough to keep the whole calendar on one screen. */
function Tile({ stop, active }: { stop: SimStop; active: boolean }) {
  const off = stop.state === "missed" || stop.state === "refunded";
  return <li title={`${stop.venue}: ${STATE[stop.state]}`} aria-label={`${dayText(stop.date)}, ${stop.city}: ${STATE[stop.state]}, ${stop.sold} sold, needs ${stop.target}`}
    className={`${styles.tile} ${off ? styles.tileOff : ""} ${stop.state === "confirmed" || stop.state === "doors" ? styles.tileOn : ""} ${stop.state === "paid" ? styles.tilePlayed : ""} ${active ? styles.tileActive : ""} ${stop.replaces ? styles.showNew : ""}`}>
    <span>{dayText(stop.date)}<b>{stop.state === "planned" ? "" : stop.sold}</b></span>
    <strong>{stop.city}</strong>
    <div className={styles.bar}>
      <span className={off ? styles.barOff : stop.sold >= stop.target ? styles.barWon : styles.barSold} style={{ width: `${(stop.sold / stop.capacity) * 100}%` }} />
      <i style={{ left: `${(stop.target / stop.capacity) * 100}%` }} />
    </div>
  </li>;
}

function Reroute({ choice, ends, recorded, onPick, onFocus, onBandPicks }: {
  choice: Choice; ends: number; recorded: boolean; onPick(option: string): void; onFocus(option: string | null): void; onBandPicks(): void;
}) {
  const [left, setLeft] = useState(CHOICE_MS);
  useEffect(() => {
    if (!ends || choice.chosen) return;
    const timer = setInterval(() => setLeft(Math.max(0, ends - Date.now())), 200);
    return () => clearInterval(timer);
  }, [ends, choice.chosen]);
  return <div className={styles.reroute}>
    <div className={styles.rerouteTop}>
      <p className={styles.rerouteTitle}>
        {choice.chosen ? "On it. The new plan is being booked." : recorded || !ends ? "The band picks a way round" : `Pick a way round. The band picks for you in ${Math.ceil(left / 1000)}`}
      </p>
      <span>Gap {choice.index} of {choice.of}</span>
      {!recorded && !!ends && !choice.chosen && choice.of - choice.index > 1 && <button type="button" onClick={onBandPicks}>Let the band pick the rest</button>}
    </div>
    <div className={styles.options}>
      {choice.options.map((option) => <button key={option.id} type="button" disabled={recorded || !!choice.chosen}
        className={`${styles.option} ${choice.chosen === option.id ? styles.optionChosen : choice.chosen ? styles.optionLost : ""}`}
        onClick={() => onPick(option.id)} onMouseEnter={() => onFocus(option.id)} onMouseLeave={() => onFocus(null)} onFocus={() => onFocus(option.id)} onBlur={() => onFocus(null)}>
        <strong>{option.title}</strong>
        <span>{option.city ? option.city.venue : "No show that night"}</span>
        <span>{driveText(option)}</span>
        <span>{option.city ? `${option.fans} fans waiting, needs ${option.target}` : "No ticket money either"}</span>
        {option.recommended && <em>Shortest detour</em>}
      </button>)}
    </div>
  </div>;
}

function Finale({ state, recorded }: { state: SimState; recorded: boolean }) {
  const played = state.stops.filter((stop) => stop.state === "paid"), lost = state.stops.filter((stop) => stop.state === "refunded").length;
  const route = onRoute(state.stops), km = tourKm(route);
  const { money } = state, all = totals(state), sol = (lamports: number) => (lamports / 1e9).toFixed(3);
  return <div className={styles.finale}>
    <p className={styles.finaleTitle}>What a tour!</p>
    <ul>
      <li><strong>{played.length}</strong> shows played</li>
      <li><strong>{played.reduce((sum, stop) => sum + stop.sold, 0).toLocaleString("en-GB")}</strong> tickets</li>
      <li><strong>{km.toLocaleString("en-GB")}</strong> km in the van</li>
      <li><strong>{lost}</strong> cancelled, all refunded</li>
    </ul>
    <p>
      {usdcText(money.returned)} of the {usdcText(money.budget, money.budget % 1e6 ? 1 : 0)} {recorded ? "went back to the wallet" : "is back in your wallet"}. The tour cost {usdcText(money.budget - money.returned)} ({usdcText(money.greenroom)} is
      Greenroom&apos;s 10%) and {sol(all.solCost)} SOL: {sol(all.fees)} in fees for {state.txs.length} transactions, and rent for
      the {money.accounts} accounts that stay on Solana. All in {Math.round((state.doneMs ?? 0) / 1000)} seconds.
    </p>
    <div className={styles.finaleActions}>
      <Link className="btn primary" href="/start?role=band">Start your own band</Link>
      <Link className="btn outline" href="/start?role=venue">Open your own venue</Link>
      <a className="btn outline" href="#encore">Encore ↓</a>
    </div>
  </div>;
}

function Receipts({ state, started }: { state: SimState; started: Date }) {
  const latest = state.txs.slice(-3).reverse();
  if (!latest.length) return null;
  const row = ({ label, signature }: { label: string; signature: string }) => <li key={signature}>
    <span>{label}</span><a href={explorerUrl("tx", signature)} target="_blank" rel="noreferrer">{short(signature)} ↗</a>
  </li>;
  return <div className={styles.receipts}>
    <div className={styles.receiptsTop}>
      <p className={styles.receiptsTitle}><strong>{state.txs.length}</strong> real Solana transactions so far, for {(totals(state).fees / 1e9).toFixed(4)} SOL in network fees. Open any of them:</p>
      <LogButtons state={state} started={started} />
    </div>
    <ul>{latest.map(row)}</ul>
    {state.txs.length > 3 && <details><summary>Show all</summary><ul className={styles.allReceipts}>{state.txs.map(row)}</ul></details>}
  </div>;
}
