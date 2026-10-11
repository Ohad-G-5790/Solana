"use client";

import { Buffer } from "buffer";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import { useMemo, type ReactNode } from "react";
import { RPC_URL } from "@/lib/config";
import { standardWalletsToInstall } from "@/lib/wallets";
import type { Rates } from "@/lib/money";
import { BandSessionProvider } from "./BandSession";
import { CurrencyProvider } from "./Currency";
import "@solana/wallet-adapter-react-ui/styles.css";

if (typeof window !== "undefined" && !(window as unknown as { Buffer?: unknown }).Buffer) {
  (window as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}

export function Providers({ rates, children }: { rates: Rates | null; children: ReactNode }) {
  // Phantom and Solflare have adapters of their own; Backpack, OKX and Jupiter connect through the
  // Wallet Standard when installed, and are listed with a download link when not
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter(), ...standardWalletsToInstall()], []);
  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <BandSessionProvider>
            <CurrencyProvider initialRates={rates}>{children}</CurrencyProvider>
          </BandSessionProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
