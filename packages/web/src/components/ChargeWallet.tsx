"use client";

import { useEffect, useRef, useState } from "react";
import { explorerUrl, solFaucet, USDC_FAUCET } from "@/lib/config";
import { useFaucet } from "./useFaucet";
import styles from "./ChargeWallet.module.css";

/** A faucet's money lands a few seconds after the visitor is back, so look more than once. */
const LOOK_AGAIN_MS = [0, 5_000, 15_000, 30_000];

/**
 * Free devnet money for the demos. Greenroom's own faucet sends the test USDC with one click. When it is off,
 * empty or says no, Circle's page is the way: it takes no address in its link, so the button copies it on the way
 * out. Solana's page opens with the address filled in. `onReturn` reads the new balance.
 */
export function ChargeWallet({ address, low = false, onReturn }: { address?: string; low?: boolean; onReturn?: () => void }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const away = useRef(false);
  const { available, amount, gift, send } = useFaucet(address, onReturn);
  const said = gift.phase === "refused" ? gift : null;
  const ours = !!address && (said ? said.again : available && gift.phase !== "sent");
  const circle = said ? said.circle : !available || !address;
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
      {gift.phase === "sending" ? <><strong>Sending {amount} USDC to your wallet.</strong> This takes a few seconds.</>
        : gift.phase === "sent" ? <><strong>{gift.amount} USDC {gift.pending ? "is on its way to your wallet." : "is in your wallet."}</strong>{gift.pending && " Devnet is slow right now. Give it a minute."} <a href={explorerUrl("tx", gift.signature)} target="_blank" rel="noreferrer">See the transfer ↗</a></>
          : copied === "yes" ? <><strong>Your address is copied.</strong> On Circle&apos;s page: pick <b>Solana Devnet</b>, paste, press <b>Send 20 USDC</b>. Then come back here.</>
            : copied === "no" ? <><strong>Copy your address by hand:</strong> <code>{address}</code>. On Circle&apos;s page pick <b>Solana Devnet</b> and paste it.</>
              : said ? <><strong>{said.error}</strong>{said.circle && <> Circle&apos;s faucet also gives 20 USDC: pick <b>Solana Devnet</b> there and paste your address. We copy it for you.</>}</>
                : available ? <><strong>Charge your wallet</strong> with free test money. {address ? `Press the button and we send you ${amount} USDC${amount >= 18 ? ", enough for any tour" : ""}.` : `Connect it, and we send you ${amount} USDC with one click.`}</>
                  : <><strong>Charge your wallet</strong> with free test money. On Circle&apos;s page pick <b>Solana Devnet</b>{address ? " and paste your address. We copy it for you." : "."} You get 20 USDC, enough for any tour.</>}
    </p>
    <div className={styles.buttons}>
      {ours && <button type="button" className={`btn ${low ? "primary" : "outline"} small`} disabled={gift.phase === "sending"} onClick={send}>
        {gift.phase === "sending" ? "Sending…" : said ? "Try again" : `Send me ${amount} USDC`}
      </button>}
      {circle && <a className={`btn ${low && !ours ? "primary" : "outline"} small`} href={USDC_FAUCET} target="_blank" rel="noreferrer" onClick={copyAndLeave}>{address ? "Copy address, get USDC ↗" : "Get test USDC ↗"}</a>}
      <a className={`btn ${low && !ours && !circle ? "primary" : "outline"} small`} href={solFaucet(address)} target="_blank" rel="noreferrer" onClick={leave}>Get test SOL ↗</a>
    </div>
  </div>;
}
