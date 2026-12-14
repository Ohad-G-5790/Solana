"use client";

import { useEffect, useState } from "react";
import { useBandSession } from "./BandSession";

/** A wallet that answers at once needs no note: it shows once the wallet has taken a moment. */
const QUIET_MS = 1200;

/**
 * One note for the whole site, at the foot of the screen, while the wallet
 * matters: waiting for the visitor to unlock and approve (as long as they
 * take, with Cancel as the way out of a wallet that never answers), still
 * reconnecting by itself after the page stopped waiting, or why it did not
 * connect.
 */
export function WalletNotice() {
  const { connectWait, connectError, dismissConnectError, cancelConnect, reconnecting } = useBandSession();
  const [late, setLate] = useState(false);
  const waitingFor = connectWait ? `${connectWait.how}:${connectWait.wallet}` : null;
  useEffect(() => {
    setLate(false);
    if (!waitingFor) return;
    const t = setTimeout(() => setLate(true), QUIET_MS);
    return () => clearTimeout(t);
  }, [waitingFor]);

  if (connectError)
    return (
      <div className="wallet-notice bad" role="status" aria-live="polite">
        <p>{connectError}</p>
        <button className="icon-btn" onClick={dismissConnectError} aria-label="Dismiss" title="Dismiss">
          ✕
        </button>
      </div>
    );
  // the band pages say "Reconnecting" themselves while they wait
  if (!connectWait || !late || (connectWait.how === "silent" && reconnecting)) return null;
  const name = connectWait.wallet === "Mobile Wallet Adapter" ? "your wallet" : connectWait.wallet;
  // an extension's window can open behind the browser; a phone shows the wallet's own screen
  const extension = window.matchMedia("(pointer: fine)").matches;
  return (
    <div className="wallet-notice" role="status" aria-live="polite">
      <p>
        {connectWait.how !== "silent" ? (
          <>
            {connectWait.how === "switched" ? (
              <>
                <b>You switched accounts in {name}.</b> Approve Greenroom there to use the new one here.
              </>
            ) : (
              <>
                <b>Approve in {name}.</b> Unlock it if it asks, then approve Greenroom.
              </>
            )}
            {extension ? ` No window? Open ${name} from your browser's toolbar.` : ""}
          </>
        ) : (
          <>
            <b>{name} has not answered yet.</b> Unlock it to reconnect, or cancel and choose a wallet.
          </>
        )}
      </p>
      <button className="btn outline small" onClick={cancelConnect}>
        Cancel
      </button>
    </div>
  );
}
