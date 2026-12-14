/**
 * What the pages say and offer about a gift from Greenroom's own faucet (lib/faucet.ts). Pure, so every case can be
 * tested without a browser. Two rules behind it: a wallet that still lacks USDC always has a way to get some, and the
 * page never says that money is there unless the chain said so.
 */
export type Gift =
  | { phase: "idle" | "sending" }
  | { phase: "sent"; amount: number; signature: string; pending: boolean; old: boolean }
  | { phase: "refused"; code: string; error: string; old: boolean };
// `old`: time enough has passed since the answer for the balance on the page to be up to date

/** Whether the wallet's balance is enough for what this page is about to do. */
export type Usdc = "enough" | "missing" | "unknown";

export interface Offer {
  text: string;
  /** Our own button, and what is on it. */
  ours?: "send" | "again";
  /** Circle's faucet, where the visitor pastes the address. */
  circle?: boolean;
}

export function offer(gift: Gift, { available, amount, usdc }: { available: boolean; amount: number; usdc: Usdc }): Offer {
  if (gift.phase === "sending") return { text: `Sending ${amount} USDC to your wallet. This takes a few seconds.`, ours: "send" };
  const first: Offer = available
    ? { text: `Press the button and we send you ${amount} USDC${amount >= 18 ? ", enough for any tour" : ""}.`, ours: "send" }
    : { text: "", circle: true };
  if (gift.phase !== "sent" && gift.phase !== "refused") return first;
  if (gift.old && usdc === "enough") return { text: "You have enough USDC." };

  if (gift.phase === "sent") {
    if (gift.pending) {
      return gift.old
        ? { text: "Your USDC did not arrive yet. Devnet is slow today.", ours: "again", circle: true }
        : { text: `${gift.amount} USDC is on its way. Devnet is slow right now. Give it a minute.` };
    }
    return gift.old && usdc === "missing" ? { text: `You already got today's ${gift.amount} USDC from us.`, circle: true } : { text: `${gift.amount} USDC is in your wallet.` };
  }
  if (gift.code === "enough") return gift.old ? { ...first, text: first.text || gift.error } : { text: gift.error };
  if (gift.code === "wait" || gift.code === "failed") return { text: gift.error, ours: "again", circle: true };
  return { text: gift.error, circle: true };
}
