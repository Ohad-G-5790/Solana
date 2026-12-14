"use client";

import { useEffect, useSyncExternalStore } from "react";
import { BASE_PATH } from "@/lib/config";

/**
 * The page's side of Greenroom's own faucet (lib/faucet.ts). One store for the whole page, because the demo page
 * shows the charge box twice and both have to say the same. Without a server (GitHub Pages) it stays off and the
 * page offers Circle's faucet, as before.
 */
const FAUCET_PATH = process.env.NEXT_PUBLIC_STATIC === "1" && BASE_PATH ? "" : `${BASE_PATH}/api/faucet`;

export type Gift =
  | { phase: "idle" | "sending" }
  | { phase: "sent"; amount: number; signature: string; pending: boolean }
  /** `again`: pressing the button once more can help. `circle`: Circle's faucet is the way out. */
  | { phase: "refused"; error: string; again: boolean; circle: boolean };
type State = { available: boolean; amount: number; gifts: Record<string, Gift> };

const OFF: State = { available: false, amount: 0, gifts: {} };
const IDLE: Gift = { phase: "idle" };
let state = OFF;
let asked = false;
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
  const tell = (gift: Gift) => set({ gifts: { ...state.gifts, [wallet]: gift } });
  tell({ phase: "sending" });
  try {
    const answer = await fetch(FAUCET_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet }) });
    const body = (await answer.json()) as { signature?: string; amount?: number; pending?: boolean; error?: string; code?: string };
    if (answer.ok && body.signature) {
      return tell({ phase: "sent", amount: body.amount ?? state.amount, signature: body.signature, pending: !!body.pending });
    }
    const again = !body.code || body.code === "failed" || body.code === "wait";
    tell({ phase: "refused", error: body.error ?? "Our faucet did not answer.", again, circle: body.code !== "wait" && body.code !== "enough" });
  } catch {
    tell({ phase: "refused", error: "Our faucet did not answer. Check your connection.", again: true, circle: true });
  }
}

/** The money shows up in the wallet's balance a moment after the transfer is confirmed; later when devnet is slow. */
const ARRIVES_MS = [0, 4_000, 12_000, 30_000];

/** Whether the faucet has money, what happened to this wallet's gift, and the button's action. `onSent` reads the balance again. */
export function useFaucet(wallet: string | undefined, onSent?: () => void) {
  const now = useSyncExternalStore(subscribe, () => state, () => OFF);
  useEffect(() => void look(), []);
  const gift = (wallet && now.gifts[wallet]) || IDLE;
  const signature = gift.phase === "sent" ? gift.signature : null;
  useEffect(() => {
    if (!signature || !onSent) return;
    const timers = ARRIVES_MS.map((ms) => setTimeout(onSent, ms));
    return () => timers.forEach(clearTimeout);
  }, [signature, onSent]);
  return { available: now.available, amount: now.amount, gift, send: () => { if (wallet) void send(wallet); } };
}
