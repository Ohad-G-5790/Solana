"use client";

import { useBandSession } from "./BandSession";
import { ConnectAndGo } from "./ConnectAndGo";

/**
 * In both demos: "Connect your wallet". Your wallet is your own account, never
 * the demo's: connecting here leaves the demo and opens your dashboard (a new
 * wallet goes on to its setup, a venue to its venue page). A wallet that is the
 * demo band's own account is asked for another one, and the demo stays open.
 */
export function ConnectBanner({ kind }: { kind: "band" | "venue" }) {
  const session = useBandSession();
  const isDemoAccount = !!session.wallet && session.wallet === session.runAuthority;
  if (session.wallet && !isDemoAccount) return null;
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
        ) : kind === "venue" ? (
          <>
            <b>Run a venue?</b> <span className="short">Your own account, separate from the demo.</span>
            <span className="long">Connect your wallet: your venue gets its own account, separate from this demo venue, and nothing is signed before you say yes.</span>
          </>
        ) : (
          <>
            <b>Ready for your own tour?</b> <span className="short">Your own account, separate from the demo.</span>
            <span className="long">
              Connect your wallet: your band or venue gets its own account, separate from this demo band, and nothing is booked before you say yes.
            </span>
          </>
        )}
      </p>
      <ConnectAndGo>Connect wallet</ConnectAndGo>
    </div>
  );
}
