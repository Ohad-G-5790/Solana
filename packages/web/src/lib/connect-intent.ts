/**
 * "Connect wallet, then go there": a button marks where the visitor wants to
 * go, and the shell sends them there once the wallet connects. Only a click
 * marks it, so a wallet reconnecting by itself never moves anyone; a mark
 * older than a few minutes (a closed wallet popup) is ignored.
 */
const KEY = "greenroom.connect-intent";
const FRESH_MS = 3 * 60_000;

export function markConnectIntent(to: string): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ to, at: Date.now() }));
  } catch {
    /* storage blocked: the visitor opens the dashboard by hand */
  }
}

export function takeConnectIntent(): string | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    const v = raw ? (JSON.parse(raw) as { to?: string; at?: number }) : null;
    return v?.to && v.at && Date.now() - v.at < FRESH_MS ? v.to : null;
  } catch {
    return null;
  }
}
