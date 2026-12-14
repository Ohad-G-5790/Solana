"use client";

import type { WalletName } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useCallback, useEffect, useState } from "react";

/**
 * Picks the same wallet once more, so that it connects with the account it is on now. wallet-adapter ignores a wallet
 * that is picked already, so the new pick waits until the old one is let go, and until the visitor looks at this tab:
 * the wallet tells every open tab about a new account, and only one of them should ask for it.
 */
export function usePickAgain(onPick?: () => void): (wallet: string) => void {
  const { wallet: chosen, select } = useWallet();
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    if (!next || chosen) return;
    const pick = () => {
      if (document.visibilityState !== "visible") return;
      setNext(null);
      onPick?.();
      select(next as WalletName);
    };
    pick();
    document.addEventListener("visibilitychange", pick);
    return () => document.removeEventListener("visibilitychange", pick);
  }, [next, chosen, select, onPick]);
  return useCallback((wallet: string) => setNext(wallet), []);
}
