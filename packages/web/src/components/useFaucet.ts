"use client";

import { useEffect, useSyncExternalStore } from "react";
import { BASE_PATH } from "@/lib/config";
import { offer, type Gift, type Usdc } from "@/lib/gift";

/**
 * The page's side of Greenroom's own faucet (lib/faucet.ts). One store for the whole page, because the demo page
 * shows the charge box twice and both have to say the same. Without a server (GitHub Pages) it stays off and the
 * page offers Circle's faucet, as before.
 */
const FAUCET_PATH = process.env.NEXT_PUBLIC_STATIC === "1" && BASE_PATH ? "" : `${BASE_PATH}/api/faucet`;
const ANSWER_MS = 60_000; // mostly two seconds; on a devnet that crawls the server can take longer, and then asking again is safe
/** When to read the balance again after an answer. Money that is still on its way is looked for longer. */
const LOOK_MS = [0, 4_000, 12_000, 30_000];
const LOOK_LONGER_MS = [...LOOK_MS, 45_000, 60_000, 75_000];
const OLD_MS = 14_000;
const OLD_PENDING_MS = 77_000;

type State = { available: boolean; amount: number; gifts: Record<string, Gift & { turn?: number }> };

const OFF: State = { available: false, amount: 0, gifts: {} };
const IDLE: Gift & { turn?: number } = { phase: "idle" };
let state = OFF;
let asked = false;
let turns = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function look() {
  if (asked || !FAUCET_PATH) return;
  asked = true;
  try {
    const answer = await fetch(FAUCET_PATH, { headers: { Accept: "application/json" } });
    const body = (await answer.json()) as { available?: unknown; amount?: unknown };
    if (answer.ok && body.available === true && typeof body.amount === "number") set({ available: true, amount: body.amount });
  } catch { /* no faucet here */ }
}

async function send(wallet: string) {
  if (state.gifts[wallet]?.phase === "sending") return;
  const turn = ++turns;
  const tell = (gift: Gift) => set({ gifts: { ...state.gifts, [wallet]: { ...gift, turn } } });
  const answered = (gift: Extract<Gift, { old: boolean }>, slow: boolean) => {
    tell(gift);
    setTimeout(() => { if (state.gifts[wallet]?.turn === turn) tell({ ...gift, old: true }); }, slow ? OLD_PENDING_MS : OLD_MS);
  };
  tell({ phase: "sending" });
  try {
    const answer = await fetch(FAUCET_PATH, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet }), signal: AbortSignal.timeout(ANSWER_MS),
    });
    const body = (await answer.json()) as { signature?: string; amount?: number; pending?: boolean; error?: string; code?: string };
    if (!answer.ok || !body.signature) return answered({ phase: "refused", code: body.code ?? "failed", error: body.error ?? "Our faucet did not answer.", old: false }, false);
    answered({ phase: "sent", amount: body.amount ?? state.amount, signature: body.signature, pending: !!body.pending, old: false }, !!body.pending);
  } catch {
    answered({ phase: "refused", code: "failed", error: "Our faucet did not answer.", old: false }, false);
  }
}

/**
 * The faucet for one wallet: what to say, which buttons to show, and the button's action. `usdc` is what the page
 * knows about the wallet's balance; `onAnswer` reads it again. `turn` counts the presses.
 */
export function useFaucet(wallet: string | undefined, usdc: Usdc, onAnswer?: () => void) {
  const now = useSyncExternalStore(subscribe, () => state, () => OFF);
  useEffect(() => void look(), []);
  const gift = (wallet && now.gifts[wallet]) || IDLE;
  const answered = gift.phase === "sent" || gift.phase === "refused" ? gift.turn : undefined;
  const pending = gift.phase === "sent" ? gift.pending : gift.phase === "refused" && (gift.code === "wait" || gift.code === "failed");
  useEffect(() => {
    if (!answered || !onAnswer) return;
    const timers = (pending ? LOOK_LONGER_MS : LOOK_MS).map((ms) => setTimeout(onAnswer, ms));
    return () => timers.forEach(clearTimeout);
  }, [answered, pending, onAnswer]);
  return {
    available: now.available, amount: now.amount, gift, turn: gift.turn ?? 0, ...offer(gift, { available: now.available, amount: now.amount, usdc }),
    signature: gift.phase === "sent" ? gift.signature : undefined, sending: gift.phase === "sending",
    send: () => { if (wallet) void send(wallet); },
  };
}
