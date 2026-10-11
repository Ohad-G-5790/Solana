"use client";

import { Buffer } from "buffer";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import { useMemo, type ReactNode } from "react";
import { RPC_URL } from "@/lib/config";
import { standardWalletsToInstall } from "@/lib/wallets";
import type { Rates } from "@/lib/money";
import { BandSessionProvider } from "./BandSession";
import { CurrencyProvider } from "./Currency";
import { WalletNotice } from "./WalletNotice";
import "@solana/wallet-adapter-react-ui/styles.css";

if (typeof window !== "undefined" && !(window as unknown as { Buffer?: unknown }).Buffer) {
  (window as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}

/**
 * Solflare's own adapter connects through Solflare's web wallet when the extension is missing: right for a
 * click, never by itself on page load (autoConnect is only the silent reconnect; a click calls connect).
 */
class SolflareAdapter extends SolflareWalletAdapter {
  async autoConnect(): Promise<void> {
    if (this.readyState === WalletReadyState.Installed) await super.autoConnect();
  }
}

export function Providers({ rates, children }: { rates: Rates | null; children: ReactNode }) {
  // Installed wallets register through the Wallet Standard (Phantom, Solflare, Backpack, OKX, Jupiter) and
  // replace the entry of the same name here. Phantom's and Solflare's own adapters stay for browsers without
  // the extension: in Safari on an iPhone they open the page inside the wallet's app (phantom.app/ul/browse),
  // where the wallet registers itself. Android gets the Mobile Wallet Adapter from wallet-adapter. Backpack,
  // OKX and Jupiter are listed with a download link until installed.
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareAdapter(), ...standardWalletsToInstall()], []);
  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <BandSessionProvider>
            <CurrencyProvider initialRates={rates}>{children}</CurrencyProvider>
            <WalletNotice />
          </BandSessionProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
