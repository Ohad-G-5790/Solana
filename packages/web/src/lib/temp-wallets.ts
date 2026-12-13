/**
 * The temporary wallets a demo run still owes its viewer, kept in this browser until their funds are back.
 * Every run has its own entry, so a new run, another tab or another wallet never replaces the keys of a
 * stopped one.
 */
export interface SavedRun { presenter: string; at?: number }
/** An approved transaction lands within its blockhash's life, about a minute and a half, or never. */
const LANDS_WITHIN_MS = 180_000;

export function tempWallets<T extends SavedRun>(store: string) {
  const load = (): Record<string, T> => {
    try {
      const saved = JSON.parse(localStorage.getItem(store) ?? "{}") as Record<string, T> | T;
      // before this file, a demo kept one run and nothing around it
      return typeof saved.presenter === "string" ? { earlier: saved as T } : (saved as Record<string, T>);
    } catch {
      return {};
    }
  };
  const lock = (run: string) => `${store}/${run}`;
  const running = async () => {
    const locks = await navigator.locks?.query().catch(() => null);
    return new Set(locks?.held?.map(({ name }) => name));
  };
  return {
    /** Throws when the browser keeps nothing: without its keys, a stopped run could never pay back. */
    keep(run: string, saved: T) {
      try {
        localStorage.setItem(store, JSON.stringify({ ...load(), [run]: { ...saved, at: Date.now() } }));
      } catch {
        throw new Error("This browser blocks storage, so a stopped run could not return your money. Allow site data for this page, then try again.");
      }
    },
    drop(run: string) {
      const rest = load();
      delete rest[run];
      try {
        if (Object.keys(rest).length) localStorage.setItem(store, JSON.stringify(rest));
        else localStorage.removeItem(store);
      } catch { /* nothing was kept either */ }
    },
    /** This viewer's stopped runs. One that is still playing, here or in another tab, is not among them. */
    async of(presenter: string): Promise<[run: string, saved: T][]> {
      const playing = await running();
      return Object.entries(load()).filter(([run, saved]) => saved.presenter === presenter && !playing.has(lock(run)));
    },
    /** Says that a run is playing until the returned function is called; a closed tab says so by itself. */
    hold(run: string): () => Promise<void> {
      let free = () => {};
      const over = new Promise<void>((resolve) => { free = resolve; });
      const held = navigator.locks?.request(lock(run), () => over).catch(() => { /* then nobody knows, as before */ });
      return async () => { free(); await held; };
    },
    /** Found empty this soon after the approval, a run may still receive its money. */
    mayStillArrive: ({ at = 0 }: T) => Date.now() - at < LANDS_WITHIN_MS,
  };
}

/** What came back from stopped runs. `waiting`: one of them was empty, but its approval may still land. */
export const NOTHING_YET = "Nothing has arrived there yet. If you approved a moment ago, try again in three minutes.";
