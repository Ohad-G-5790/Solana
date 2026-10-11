import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { connection, type WalletLike } from "./greenroom";
import { totalEuro, type Scale } from "./money";
import type { RunShow } from "./run";

/** One payout: a played show and the share that went to this wallet at settlement. */
export interface Payout {
  show: string;
  city: string;
  venueName?: string;
  date: number;
  /** In euros at full scale (lib/money.ts). */
  euro: number;
  pct: number;
}

/** What a band (or a venue) was paid from its played shows: payouts go straight to the wallet when a show settles. */
export function payouts(shows: RunShow[], who: "band" | "venue", scale: Scale): Payout[] {
  return shows
    .filter((s) => s.state === "settled")
    .map((s) => {
      const venueBps = s.venueBps ?? 3000;
      const payeeBps = s.payees.reduce((n, p) => n + p.bps, 0);
      const bps = who === "venue" ? venueBps : 10_000 - venueBps - payeeBps;
      const money = s.ticketsSold * (s.ticketPriceLamports ?? 0);
      return { show: s.show, city: s.city, venueName: s.venueName, date: s.date, euro: totalEuro((money * bps) / 10_000, scale), pct: bps / 100 };
    })
    .sort((a, b) => b.date - a.date);
}

/** A Solana address, or null with why not. */
export function parseAddress(text: string): PublicKey | null {
  try {
    const k = new PublicKey(text.trim());
    return PublicKey.isOnCurve(k.toBytes()) ? k : null;
  } catch {
    return null;
  }
}

/** Fees and the rent a wallet keeps: what a withdrawal leaves behind. */
export const KEEP_SOL = 0.001;

/** Send SOL from the connected wallet to a Solana address (one transfer, signed in the wallet). */
export async function withdrawSol(wallet: WalletLike, to: PublicKey, sol: number): Promise<string> {
  const lamports = Math.round(sol * LAMPORTS_PER_SOL);
  if (lamports <= 0) throw new Error("Enter an amount above zero.");
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: to, lamports }));
  const signed = await wallet.signTransaction(tx);
  const sig = await connection.sendRawTransaction(signed.serialize());
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}
