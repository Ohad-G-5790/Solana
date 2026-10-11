"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useBandSession } from "./BandSession";
import { WalletButton } from "./WalletButton";

const FROM_BANNER = "greenroom.connect-from-demo";

/**
 * In the demo: "Connect your wallet". Your wallet is your own account, never
 * the demo band's: connecting here leaves the demo and opens your band (or
 * its setup). A wallet that is the demo band's own account is asked for
 * another one, and the demo stays open.
 */
export function ConnectBanner() {
  const session = useBandSession();
  const router = useRouter();
  const asked = useRef(false);
  const isDemoAccount = !!session.wallet && session.wallet === session.runAuthority;

  // remember the click across the wallet's popup (and a reload while it connects)
  const mark = () => {
    asked.current = true;
    try {
      window.sessionStorage.setItem(FROM_BANNER, "1");
    } catch {
      /* the ref covers this page view */
    }
  };
  useEffect(() => {
    if (!session.guest || !session.wallet || isDemoAccount) return;
    let fromBanner = asked.current;
    try {
      fromBanner ||= window.sessionStorage.getItem(FROM_BANNER) === "1";
      window.sessionStorage.removeItem(FROM_BANNER);
    } catch {
      /* storage blocked */
    }
    asked.current = false;
    if (!fromBanner) return;
    session.setGuest(false);
    router.push("/");
  }, [session, isDemoAccount, router]);

  if (!session.guest || (session.wallet && !isDemoAccount)) return null;
  return (
    <div className="connect-banner" role="region" aria-label="Connect your wallet">
      <span className="connect-icon" aria-hidden>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M16 13.5h.01" />
        </svg>
      </span>
      <p className="small">
        {isDemoAccount ? (
          <>
            <b>This wallet is the demo band&apos;s own account.</b> Your band needs its own: connect a different wallet to set it up. The demo stays open meanwhile.
          </>
        ) : (
          <>
            <b>Ready for your own tour?</b> Connect your wallet: your band or venue gets its own account, separate from this demo band, and nothing is booked
            before you say yes.
          </>
        )}
      </p>
      <div onClickCapture={mark}>
        <WalletButton>Connect wallet</WalletButton>
      </div>
    </div>
  );
}
