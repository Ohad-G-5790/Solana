/**
 * What the pages say and offer about a gift from Greenroom's own faucet (lib/faucet.ts). Pure, so every case can be
 * tested without a browser. The rule behind it: a wallet that still lacks USDC always has a way to get some.
 */
export type Gift =
  | { phase: "idle" | "sending" }
  /** `old`: time enough has passed for the money to show up in the balance. */
  | { phase: "sent"; amount: number; signature: string; pending: boolean; old: boolean }
  | { phase: "refused"; code: string; error: string };

export interface Offer {
  text: string;
  /** Our own button, and what is on it. */
  ours?: "send" | "again";
  /** Circle's faucet, where the visitor pastes the address. */
  circle?: boolean;
}

/** `missing`: the wallet has less USDC than this page needs, or we do not know yet. */
export function offer(gift: Gift, { available, amount, missing }: { available: boolean; amount: number; missing: boolean }): Offer {
  const first: Offer = available
    ? { text: `Press the button and we send you ${amount} USDC${amount >= 18 ? ", enough for any tour" : ""}.`, ours: "send" }
    : { text: "", circle: true };
  switch (gift.phase) {
    case "idle": return first;
    case "sending": return { text: `Sending ${amount} USDC to your wallet. This takes a few seconds.`, ours: "send" };
    case "sent":
      if (!gift.old) return { text: gift.pending ? `${gift.amount} USDC is on its way. Devnet is slow right now. Give it a minute.` : `${gift.amount} USDC is in your wallet.` };
      if (!missing) return { text: `${gift.amount} USDC is in your wallet.` };
      if (gift.pending) return { text: "Your USDC did not arrive. Devnet is slow today.", ours: "again", circle: true };
      return { text: `You already got today's ${gift.amount} USDC from us.`, circle: true };
    case "refused":
      if (gift.code === "enough") return missing ? { ...first, text: first.text || gift.error } : { text: gift.error };
      if (gift.code === "wait" || gift.code === "failed") return { text: gift.error, ours: "again", circle: true };
      return { text: gift.error, circle: true };
  }
}
