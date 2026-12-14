"use client";

import { useEffect, useRef, useState } from "react";
import { solFaucet, USDC_FAUCET } from "@/lib/config";
import styles from "./ChargeWallet.module.css";

/** A faucet's money lands a few seconds after the visitor is back, so look more than once. */
const LOOK_AGAIN_MS = [0, 5_000, 15_000, 30_000];

/**
 * Free devnet money for the demos. Circle's page takes no address in its link, so the button copies it on the
 * way out; Solana's page opens with it filled in. Back from a faucet, `onReturn` reads the new balance.
 */
export function ChargeWallet({ address, low = false, onReturn }: { address?: string; low?: boolean; onReturn?: () => void }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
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
    if (address) navigator.clipboard.writeText(address).then(() => setCopied("yes"), () => setCopied("no"));
  }

  return <div className={`${styles.charge} ${low ? styles.low : ""}`} role="group" aria-label="Charge your wallet">
    <p role="status">
      {copied === "yes" ? <><strong>Your address is copied.</strong> On Circle&apos;s page: pick <b>Solana Devnet</b>, paste, press <b>Send 20 USDC</b>. Then come back here.</>
        : copied === "no" ? <><strong>Copy your address by hand:</strong> <code>{address}</code>. On Circle&apos;s page pick <b>Solana Devnet</b> and paste it.</>
          : <><strong>Charge your wallet</strong> with free test money. On Circle&apos;s page pick <b>Solana Devnet</b>{address ? " and paste your address. We copy it for you." : "."} You get 20 USDC, enough for any tour.</>}
    </p>
    <div className={styles.buttons}>
      <a className={`btn ${low ? "primary" : "outline"} small`} href={USDC_FAUCET} target="_blank" rel="noreferrer" onClick={copyAndLeave}>{address ? "Copy address, get USDC ↗" : "Get test USDC ↗"}</a>
      <a className="btn outline small" href={solFaucet(address)} target="_blank" rel="noreferrer" onClick={leave}>Get test SOL ↗</a>
    </div>
  </div>;
}
