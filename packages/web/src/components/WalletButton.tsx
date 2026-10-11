"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { BaseWalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useEffect, useMemo, useState } from "react";
import { useBandSession } from "./BandSession";

/** Android's Mobile Wallet Adapter opens whichever wallet app the phone has: "your wallet", not its own name. */
const walletLabel = (name: string | undefined) => (!name || name === "Mobile Wallet Adapter" ? "your wallet" : name);

/**
 * The wallet button: Connect (the caller's words) → the wallet list → "Approve in Phantom…" while the wallet's
 * window waits for the visitor → the connected address, with Copy address, Change wallet and Disconnect.
 * A chosen wallet that is not connected reads "Connect Phantom". The labels say the state; no children, which
 * would replace the label in every state.
 *
 * The button reads the remembered wallet from browser storage on its first render, so it cannot match the
 * server's HTML: render it after mount.
 */
export function WalletButton({ children = "Connect wallet" }: { children?: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { wallet } = useWallet();
  const { connectWait, reconnecting } = useBandSession();
  const name = walletLabel(wallet?.adapter.name);
  const silent = connectWait ? connectWait.how === "silent" : reconnecting;
  const labels = useMemo(
    () => ({
      "no-wallet": children,
      "has-wallet": `Connect ${name}`,
      connecting: silent ? "Reconnecting…" : `Approve in ${name}…`,
      "copy-address": "Copy address",
      copied: "Copied",
      "change-wallet": "Change wallet",
      disconnect: "Disconnect",
    }),
    [children, name, silent],
  );
  if (!mounted)
    return (
      <span className="btn primary" aria-hidden style={{ visibility: "hidden" }}>
        {children}
      </span>
    );
  return <BaseWalletMultiButton labels={labels} />;
}
