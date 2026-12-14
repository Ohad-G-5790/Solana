"use client";

import { useAnchorWallet, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Usdc } from "@/lib/gift";
import { ChargeWallet } from "./ChargeWallet";
import { TourSimulation } from "./TourSimulation";
import { WalletButton } from "./WalletButton";
import {
  DEMO_CAPACITY, DEMO_NEEDS, DEMO_PLAN, DEMO_PRICE, DEMO_TARGET, fundingProblem, hasLeftovers, returnLeftovers, runDemo,
  type DemoRole, type DemoSnapshot, type DemoStatus, type DemoStep,
} from "@/lib/capstone-demo";
import type { CapstoneLifecycle } from "@/lib/capstone-chain";
import { explorerUrl } from "@/lib/config";
import { glide } from "@/lib/motion";
import { NOTHING_YET } from "@/lib/temp-wallets";
import { noWindow, walletLabel } from "@/lib/wallets";
import styles from "./CapstoneDemo.module.css";

type Phase = "idle" | "running" | "done" | "failed";

const STATE: Record<CapstoneLifecycle, string> = {
  proposed: "Proposed", on_sale: "On sale", sales_confirmed: "Sales confirmed",
  played: "Played", cancelled: "Cancelled", settled: "Settled",
};
const STATUS: Record<DemoStatus, string> = { waiting: "Waiting", running: "Running", done: "Done", locked: "Locked", failed: "Failed" };
const CAST: { role: DemoRole; label: string }[] = [
  { role: "band", label: "Band" }, { role: "venue", label: "Venue" }, { role: "fanA", label: "Fan 1" }, { role: "fanB", label: "Fan 2" },
];

const usdc = (value: bigint) => `${(Number(value) / 1e6).toFixed(2)} USDC`;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const fresh = (): DemoStep[] => DEMO_PLAN.map((step) => ({ ...step, status: "waiting" }));
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

function showDay(date: number) {
  const day = new Date(Date.UTC(Math.floor(date / 10000), Math.floor(date / 100) % 100 - 1, date % 100));
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "long" }).format(day);
}

export function CapstoneDemo() {
  const wallet = useAnchorWallet();
  const [steps, setSteps] = useState<DemoStep[]>(fresh);
  const [phase, setPhase] = useState<Phase>("idle");
  const [show, setShow] = useState<DemoSnapshot | null>(null);
  const [cast, setCast] = useState<Record<DemoRole, string> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [holds, setHolds] = useState<Usdc>("unknown"); // whether the wallet's USDC is enough
  const [unread, setUnread] = useState(false); // devnet did not say what the wallet holds
  const [approve, setApprove] = useState<"first" | "again" | null>(null);
  const [leftovers, setLeftovers] = useState(false);
  const [returning, setReturning] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean; signature?: string } | null>(null);
  const [started, setStarted] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const running = useRef<HTMLLIElement | null>(null);
  const address = wallet?.publicKey.toBase58();
  const walletName = walletLabel(useWallet().wallet?.adapter.name);
  const account = useRef(address); // the last one connected: a finished run on the page belongs to it
  const control = useRef<HTMLElement | null>(null);
  const reading = useRef<string | null>(null);
  const latest = useRef(address); // an answer about the account the visitor has switched away from says nothing

  const check = useCallback(async () => {
    if (!address) return;
    const key = new PublicKey(address);
    const left = await hasLeftovers(key);
    if (latest.current !== address) return;
    setLeftovers(left);
    if (reading.current === address) return; // asked already, and no answer yet
    reading.current = address;
    try {
      const funds = await fundingProblem(key);
      if (latest.current !== address) return;
      setProblem(funds.problem);
      setHolds(funds.usdc);
      setUnread(false);
    } catch {
      if (latest.current === address) setUnread(true);
    } finally {
      if (reading.current === address) reading.current = null;
    }
  }, [address]);

  const playing = phase === "running";
  useEffect(() => {
    if (!address || account.current === address) return;
    if (account.current && !playing) {
      setPhase("idle");
      setSteps(fresh());
      setShow(null);
      setCast(null);
      setNotice(null);
    }
    account.current = address;
  }, [address, playing]);

  useEffect(() => {
    latest.current = address;
    setProblem(null);
    setHolds("unknown");
    setUnread(false);
    setLeftovers(false);
    void check();
  }, [address, check]);

  // a wallet that is still being read after a while is worth a word
  useEffect(() => {
    if (!address || holds !== "unknown" || problem) return;
    const timer = setTimeout(() => setUnread(true), 8_000);
    return () => clearTimeout(timer);
  }, [address, holds, problem]);
  // devnet did not answer: the page asks again by itself
  useEffect(() => {
    if (!unread) return;
    const timer = setInterval(() => void check(), 10_000);
    return () => clearInterval(timer);
  }, [unread, check]);

  useEffect(() => {
    if (phase !== "running") return;
    const timer = setInterval(() => setElapsed(Date.now() - started), 250);
    return () => clearInterval(timer);
  }, [phase, started]);

  useEffect(() => {
    running.current?.scrollIntoView({ block: "nearest", behavior: glide() });
  }, [steps]);
  useEffect(() => {
    if (approve) control.current?.scrollIntoView({ block: "nearest", behavior: glide() });
  }, [approve]);

  async function play() {
    if (!wallet || phase === "running") return;
    setSteps(fresh());
    setShow(null);
    setCast(null);
    setNotice(null);
    setPhase("running");
    const start = Date.now();
    const fundSays = (detail?: string) => setSteps((current) => current.map((step) => (step.id === "fund" ? { ...step, detail } : step)));
    setStarted(start);
    setElapsed(0);
    try {
      await runDemo(wallet, {
        step: (id, patch) => setSteps((current) => current.map((step) => (step.id === id ? { ...step, ...patch } : step))),
        show: setShow,
        wallets: setCast,
        approve: (ask) => {
          setApprove(ask);
          if (ask) fundSays(undefined);
        },
        sending: () => fundSays("Approved. The money is on its way."),
      });
      setPhase("done");
    } catch (error) {
      setPhase("failed");
      setNotice({ text: reason(error), error: true });
    } finally {
      setElapsed(Date.now() - start);
      const left = await hasLeftovers(wallet.publicKey);
      if (latest.current === wallet.publicKey.toBase58()) setLeftovers(left);
    }
  }

  async function sweep() {
    if (!wallet || returning) return;
    setReturning(true);
    setNotice({ text: "Returning the temporary wallets' funds…" });
    try {
      const { signature, waiting } = await returnLeftovers(wallet);
      setNotice({ text: signature ? "The leftover SOL and USDC are back in your wallet." : waiting ? NOTHING_YET : "There was nothing left to return.", signature });
      if (latest.current === wallet.publicKey.toBase58()) setLeftovers(waiting);
      void check();
    } catch (error) {
      setNotice({ text: `Couldn't return the funds yet. ${reason(error)}`, error: true });
    } finally {
      setReturning(false);
    }
  }

  const transactions = steps.filter((step) => step.signature).length;
  const sold = show?.sold ?? 0;
  const capacity = show?.capacity ?? DEMO_CAPACITY;
  const target = show?.target ?? DEMO_TARGET;

  return <>
  <div className={styles.page}>
    <header className={styles.header}>
      <div>
        <p className={styles.eyebrow}>Solana devnet · live</p>
        <h1>One show, start to finish</h1>
        <p className="muted">Press Play and watch a band, a venue and two fans use the USDC escrow. Every step is a real devnet transaction.</p>
      </div>
      <div className={styles.headerActions}>
        <a href="#tour" className="btn outline">Whole tour</a>
        <Link href="/capstone" className="btn outline">Escrow page</Link>
        <WalletButton />
      </div>
    </header>

    <section ref={control} className={`card ${styles.control} ${approve ? styles.approve : ""}`} aria-labelledby="play-heading">
      <div>
        <h2 id="play-heading">{approve ? `Approve in ${walletName}` : phase === "running" ? "Running on devnet" : phase === "done" ? "Show complete" : "Play the demo"}</h2>
        {phase === "idle" && <p className="muted">
          You approve one transaction: it funds the cast with {(DEMO_NEEDS.lamports / 1e9).toFixed(2)} SOL at most and {usdc(DEMO_NEEDS.usdc)} from your devnet wallet.
          The rest runs by itself, and what&apos;s left comes back at the end.
        </p>}
        {approve && <p role="status">
          {approve === "again" && <><strong>That took a little too long, and nothing was sent. Please approve once more.</strong><br /></>}
          It asks you to approve one transaction. <strong>No window?</strong> {noWindow(walletName)}
        </p>}
        {phase === "running" && !approve && <p className="muted">{transactions} transactions confirmed · {clock(elapsed)}</p>}
        {phase === "done" && <p className="muted">{transactions} devnet transactions in {clock(elapsed)}. The fans never held any SOL.</p>}
        {phase === "failed" && transactions > 0 && <p className="muted">The run stopped after {transactions} transactions.</p>}
        {wallet && unread && phase !== "running" && <p className={styles.warning} role="status">Devnet is not answering right now. This page keeps trying by itself.</p>}
        {wallet && problem && !unread && phase !== "running" && <p className={styles.warning} role="status">{problem} <Link className={styles.link} href="/start?role=play">Get free test money</Link></p>}
        {!wallet && <p className="muted small">Connect a wallet set to devnet to start. <Link className={styles.link} href="/start?role=play">New here? Set up in 5 minutes</Link></p>}
      </div>
      <div className={styles.controlActions}>
        <button type="button" className={`btn ${leftovers && phase !== "running" ? "outline" : "primary"} ${styles.play}`} onClick={() => void play()}
          disabled={!wallet || holds === "unknown" || !!problem || returning || phase === "running"}>
          {approve ? "Waiting for you…" : phase === "running" ? "Running…" : wallet && holds === "unknown" && !problem ? "Reading your wallet…" : phase === "idle" ? "▶ Play" : "▶ Play again"}
        </button>
        {wallet && leftovers && phase !== "running" && <button type="button" className="btn primary" disabled={returning} onClick={() => void sweep()}>Return leftover funds</button>}
      </div>
    </section>
    {notice && <section className={`${styles.notice} ${notice.error ? styles.noticeError : ""}`} role={notice.error ? "alert" : "status"}>
      <p>{notice.text}</p>
      {notice.signature && <a href={explorerUrl("tx", notice.signature)} target="_blank" rel="noreferrer">View on Explorer ↗</a>}
    </section>}
    <ChargeWallet address={address} low={!!wallet && !!problem && phase !== "running"} usdc={holds} onReturn={phase === "running" ? undefined : check} />

    <div className={styles.columns}>
      <section className="card" aria-labelledby="steps-heading">
        <h2 id="steps-heading">Steps</h2>
        <ol className={styles.steps}>
          {steps.map((step, index) => <li key={step.id} ref={step.status === "running" && step.id !== "fund" ? running : undefined}
            className={`${styles.step} ${styles[step.status]}`} aria-current={step.status === "running" ? "step" : undefined}>
            <span className={styles.marker} aria-hidden="true">{step.status === "done" ? "✓" : step.status === "failed" ? "✕" : step.status === "locked" ? "🔒" : index + 1}</span>
            <div className={styles.stepBody}>
              <p className={styles.stepTitle}>
                <strong>{step.title}</strong>
                <span className={styles.who}>{step.who}</span>
                <span className={styles.srOnly}> · {STATUS[step.status]}</span>
              </p>
              {(step.status === "running" || step.status === "failed" || step.status === "locked" || (phase === "idle" && index === 0)) &&
                <p className={styles.explain}>{step.explain}</p>}
              {step.detail && <p className={styles.detail}>{step.detail}</p>}
              {step.signature && <a className={styles.link} href={explorerUrl("tx", step.signature)} target="_blank" rel="noreferrer">
                View transaction {short(step.signature)} on Explorer ↗
              </a>}
            </div>
            {step.status === "running" && <span className={styles.spinner} aria-hidden="true" />}
          </li>)}
        </ol>
      </section>

      <aside className={styles.side}>
        <section className="card" aria-labelledby="show-heading" aria-live="polite">
          <div className={styles.showHead}>
            <h2 id="show-heading">The show</h2>
            <span className={`pill ${show ? styles[`state_${show.state}`] : ""}`}>{show ? STATE[show.state] : "Not proposed yet"}</span>
          </div>
          <p className="muted small">Greenroom Demo Band at Greenroom Demo Hall, Berlin · {DEMO_CAPACITY} tickets at {usdc(DEMO_PRICE)}</p>
          <div className={styles.tickets} role="img" aria-label={`${sold} of ${capacity} tickets sold; the target is ${target}`}>
            {Array.from({ length: capacity }, (_, index) => <span key={index}
              className={`${styles.seat} ${index < sold ? styles.sold : ""} ${index === target - 1 ? styles.targetSeat : ""}`} />)}
          </div>
          <p className="small">{sold} of {capacity} sold · target {target} (60%)</p>
          <dl className={styles.facts}>
            <div><dt>In escrow</dt><dd>{usdc(show?.held ?? 0n)}</dd></div>
            <div><dt>Scan budget</dt><dd>{usdc(show?.scanBudget ?? 0n)}</dd></div>
            <div><dt>Show date</dt><dd>{show ? showDay(show.showDate) : "About 5 months ahead"}</dd></div>
            <div><dt>Time zone</dt><dd>{show?.timeZone ?? "Europe/Berlin"}</dd></div>
          </dl>
          {show && <a className={styles.link} href={explorerUrl("address", show.show)} target="_blank" rel="noreferrer">Show account {short(show.show)} ↗</a>}
        </section>

        <section className="card" aria-labelledby="cast-heading">
          <h2 id="cast-heading">The cast</h2>
          <p className="muted small">Temporary wallets made in this browser for this run.</p>
          <ul className={styles.cast}>
            {CAST.map(({ role, label }) => <li key={role}>
              <span>{label}</span>
              {cast ? <a href={explorerUrl("address", cast[role])} target="_blank" rel="noreferrer">{short(cast[role])}</a> : <span className="muted">—</span>}
              <span className="muted small">{role.startsWith("fan") ? "USDC only, 0 SOL" : "SOL and USDC"}</span>
            </li>)}
          </ul>
        </section>
      </aside>
    </div>

  </div>
  <TourSimulation invite={phase === "done"} />
  </>;
}
