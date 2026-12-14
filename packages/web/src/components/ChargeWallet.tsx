"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { explorerUrl, solFaucet, USDC_FAUCET } from "@/lib/config";
import type { Usdc } from "@/lib/gift";
import { useFaucet } from "./useFaucet";
import styles from "./ChargeWallet.module.css";

/** A faucet's money lands a few seconds after the visitor is back, so look more than once. */
const LOOK_AGAIN_MS = [0, 5_000, 15_000, 30_000];

/**
 * Free devnet money for the demos: one line across the box for USDC, one for SOL. Greenroom's own faucet sends the
 * test USDC with one click. When it is off, empty or says no, Circle's page is the way: it takes no address in its
 * link, so the button copies it on the way out. Solana's page opens with the address filled in. `onReturn` reads the
 * new balance; `low` says that the wallet lacks something for this demo, `usdc` what is known about its USDC.
 */
export function ChargeWallet({ address, low = false, usdc = "unknown", onReturn }: { address?: string; low?: boolean; usdc?: Usdc; onReturn?: () => void }) {
  // only while Circle's faucet is the way, and until ours is asked again, here or in the page's other box
  const [copy, setCopy] = useState<{ turn: number; done: boolean } | null>(null);
  // the demo page shows this box twice: only the one in use is read out
  const [inUse, setInUse] = useState(false);
  const away = useRef(false);
  const line = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  const { available, amount, gift, turn, text, ours, circle, signature, sending, send } = useFaucet(address, usdc, onReturn);
  const copied = circle && copy?.turn === turn ? copy : null;
  useEffect(() => {
    if (!onReturn) return;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const back = () => {
      if (!away.current || document.visibilityState !== "visible") return;
      away.current = false;
      timers.forEach(clearTimeout);
      timers = LOOK_AGAIN_MS.map((ms) => setTimeout(onReturn, ms));
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [onReturn]);
  // the pressed button may be gone with the answer: the keyboard goes on from the answer
  useEffect(() => {
    if (sending || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === document.body || line.current?.parentElement?.contains(document.activeElement)) line.current?.focus({ preventScroll: true });
  }, [sending]);

  // connected from this box: the window it opened is gone, and the keyboard goes on from here too
  const { wallet, connect } = useWallet();
  const { setVisible } = useWalletModal();
  const connecting = useRef(false);
  function connectFirst() {
    connecting.current = true;
    if (wallet) connect().catch(() => { /* BandSession says why */ });
    else setVisible(true);
  }
  useEffect(() => {
    if (!address || !connecting.current) return;
    connecting.current = false;
    if (document.activeElement === document.body) line.current?.focus({ preventScroll: true });
  }, [address]);

  const leave = () => { away.current = true; };
  function copyAndLeave() {
    leave();
    if (address) navigator.clipboard.writeText(address).then(() => setCopy({ turn, done: true }), () => setCopy({ turn, done: false }));
  }
  function ask() {
    if (sending) return;
    pressed.current = true;
    send();
  }

  function words(): ReactNode {
    if (copied?.done) return <><strong>Your address is copied.</strong> On Circle&apos;s page: pick <b>Solana Devnet</b>, paste, press <b>Send 20 USDC</b>. Then come back here.</>;
    if (copied) return <><strong>Copy your address by hand:</strong> <code>{address}</code>. On Circle&apos;s page pick <b>Solana Devnet</b> and paste it.</>;
    const title = <><strong>Charge your wallet</strong> with free test money.</>;
    if (gift.phase === "idle") return <>{title} You need both: USDC buys the tickets, SOL pays the small network fees.</>;
    return <>
      <strong>{text}</strong>
      {signature && <> <a href={explorerUrl("tx", signature)} target="_blank" rel="noreferrer">See the transfer ↗</a></>}
      {circle && <> Circle&apos;s faucet {ours ? "also gives" : "gives you"} 20 USDC: pick <b>Solana Devnet</b> there and paste your address. We copy it for you.</>}
    </>;
  }

  // the one green line: what this wallet lacks
  const main = usdc === "enough" ? "sol" : address && ours ? "ours" : circle ? "circle" : "sol";
  const look = (line: typeof main) => `${styles.line} ${styles[line === "sol" ? "sol" : "usdc"]} ${low && main === line ? styles.main : ""}`;
  return <div className={`${styles.charge} ${low ? styles.low : ""}`} role="group" aria-label="Charge your wallet"
    onFocus={() => setInUse(true)} onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setInUse(false); }}>
    <p ref={line} tabIndex={-1} aria-live={inUse ? "polite" : "off"}>{words()}</p>
    {!address && available && <button type="button" className={look("ours")} onClick={connectFirst}>
      <b>Get {amount} USDC on DevNet</b><span>Connect your wallet first. We send it there.</span>
    </button>}
    {address && ours && <button type="button" className={look("ours")} aria-disabled={sending} onClick={ask}>
      <b>{sending ? "Sending…" : ours === "again" ? "Try again" : `Charge with ${amount} USDC on DevNet`}</b>
      <span>We send it to your wallet {address.slice(0, 4)}…{address.slice(-4)}.</span>
    </button>}
    {(address ? circle : !available) && <a className={look("circle")} href={USDC_FAUCET} target="_blank" rel="noreferrer" onClick={copyAndLeave}>
      <b>Get 20 USDC on DevNet ↗</b><span>{address ? "Circle's page opens, and we copy your address for you. Pick Solana Devnet and paste it." : "Circle's page opens. Pick Solana Devnet and paste your address."}</span>
    </a>}
    {/* the line stays where it was, so a second click does not land on the SOL line */}
    {address && !ours && !circle && <div className={`${styles.line} ${styles.usdc} ${styles.done}`}>
      <b>{gift.phase === "sent" && gift.pending ? "USDC is on its way" : "USDC is here ✓"}</b>
    </div>}
    <a className={look("sol")} href={solFaucet(address)} target="_blank" rel="noreferrer" onClick={leave}>
      <b>Get SOL on DevNet ↗</b><span>{address ? "Solana's page opens with your address filled in. Press Confirm Airdrop." : "Solana's page opens. Paste your address and press Confirm Airdrop."}</span>
    </a>
  </div>;
}
