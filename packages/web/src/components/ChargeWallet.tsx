"use client";

import { useEffect, useRef, useState } from "react";
import type { Usdc } from "@/lib/capstone-demo";
import { solFaucet, USDC_FAUCET } from "@/lib/config";
import styles from "./ChargeWallet.module.css";

/** A faucet's money lands a few seconds after the visitor is back, so look more than once. */
const LOOK_AGAIN_MS = [0, 5_000, 15_000, 30_000];

/**
 * Free devnet money for the demos: one line across the box for USDC, one for SOL, and each opens the faucet's own
 * website. Circle's page takes no address in its link, so the line copies it on the way out; Solana's page opens with
 * it filled in. Back from a faucet, `onReturn` reads the new balance. `low` says that the wallet lacks something for
 * this demo, `usdc` what is known about its USDC.
 */
export function ChargeWallet({ address, low = false, usdc = "unknown", onReturn }: { address?: string; low?: boolean; usdc?: Usdc; onReturn?: () => void }) {
  const [copied, setCopied] = useState<{ address: string; done: boolean } | null>(null);
  const away = useRef(false);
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

  const leave = () => { away.current = true; };
  function copyAndLeave() {
    leave();
    if (address) navigator.clipboard.writeText(address).then(() => setCopied({ address, done: true }), () => setCopied({ address, done: false }));
  }

  const copy = copied?.address === address ? copied : null; // not an address of a wallet that is gone
  // the green line: what this wallet lacks
  const look = (kind: "usdc" | "sol") => `${styles.line} ${styles[kind]} ${low && (usdc === "enough" ? "sol" : "usdc") === kind ? styles.main : ""}`;
  return <div className={`${styles.charge} ${low ? styles.low : ""}`} role="group" aria-label="Charge your wallet">
    <p role="status">
      {copy?.done ? <><strong>Your address is copied.</strong> On Circle&apos;s page: pick <b>Solana Devnet</b>, paste, press <b>Send 20 USDC</b>. Then come back here.</>
        : copy ? <><strong>Copy your address by hand:</strong> <code>{address}</code>. On Circle&apos;s page pick <b>Solana Devnet</b> and paste it.</>
          : <><strong>Charge your wallet</strong> with free test money. You need both: USDC buys the tickets, SOL pays the small network fees.</>}
    </p>
    <a className={look("usdc")} href={USDC_FAUCET} target="_blank" rel="noreferrer" onClick={copyAndLeave}>
      <b>Get USDC on DevNet ↗</b><span>{address ? "Circle's page opens, and we copy your address for you. Pick Solana Devnet and paste it." : "Circle's page opens. Pick Solana Devnet and paste your address."}</span>
    </a>
    <a className={look("sol")} href={solFaucet(address)} target="_blank" rel="noreferrer" onClick={leave}>
      <b>Get SOL on DevNet ↗</b><span>{address ? "Solana's page opens with your address filled in. Press Confirm Airdrop." : "Solana's page opens. Paste your address and press Confirm Airdrop."}</span>
    </a>
  </div>;
}
