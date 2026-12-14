"use client";

import { WalletReadyState, type WalletError } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BandAccount, VenueAccount } from "@/lib/greenroom";
import { takeConnectIntent } from "@/lib/connect-intent";
import { usePickAgain } from "@/lib/pick-again";
import { getRun, isStaticMode } from "@/lib/run";

/**
 * A wallet asked to connect: by the visitor ("asked": its window is open, or it is locked), because they switched to
 * an account in it that this site has not met ("switched"), or by itself on page load ("silent").
 */
export interface ConnectWait {
  wallet: string;
  how: "asked" | "switched" | "silent";
}

/**
 * Whose band the band pages show. A connected wallet is the band: its
 * on-chain BandProfile, its tours, its approvals. Without a wallet the band
 * pages ask to connect. The demo band is a separate place: once the visitor
 * chooses to explore it, the band pages show the demo band until they leave
 * the demo, whether a wallet is connected or not.
 */
export interface BandSession {
  /** The connected wallet, if any. */
  wallet: string | null;
  /** Exploring the demo band: the band pages show it, with or without a connected wallet. */
  guest: boolean;
  setGuest: (on: boolean) => void;
  /** The band authority the band pages show; null means "connect first". */
  authority: string | null;
  /** The connected wallet's band profile: undefined while loading (or the RPC is unreachable), null when it has none. */
  profile: BandAccount | null | undefined;
  profileError: string | null;
  /** The connected wallet's venue profile: undefined while loading, null when it has none. */
  venue: VenueAccount | null | undefined;
  refreshProfile: () => void;
  /** The band of the run the dashboard bundle or local agents recorded. */
  runAuthority: string | null;
  /** A wallet used here before is reconnecting by itself: do not flash the connect screen. */
  reconnecting: boolean;
  /** The wallet the page is waiting for, and why; null when none is connecting. */
  connectWait: ConnectWait | null;
  /** Why the visitor's last connection attempt failed, in one sentence; null when it did not. */
  connectError: string | null;
  dismissConnectError: () => void;
  /** Stop waiting for the wallet and forget the choice: the button picks a wallet again. */
  cancelConnect: () => void;
}

/**
 * How long a wallet remembered from an earlier visit may take to reconnect by
 * itself (silently, without a window) before the band pages show the connect
 * screen. Only this silent reconnect is given up on, and only by no longer
 * waiting for it: a wallet the visitor picked waits for them as long as they
 * take to unlock it and approve, and is cancelled only by the visitor.
 */
const RECONNECT_WAIT_MS = 6000;
/** Where wallet-adapter remembers the chosen wallet (WalletProvider's localStorageKey). */
const WALLET_KEY = "walletName";
/** Android's Mobile Wallet Adapter (@solana-mobile/wallet-adapter-mobile): it reconnects from its cached authorization. */
const MOBILE_WALLET_ADAPTER = "Mobile Wallet Adapter";
/** Errors a wallet raises while connecting (signing errors are shown where the signing happens). */
const CONNECT_ERRORS = new Set(["WalletConnectionError", "WalletNotReadyError", "WalletAccountError", "WalletPublicKeyError", "WalletWindowClosedError", "WalletWindowBlockedError", "WalletTimeoutError", "WalletLoadError", "WalletConfigError"]);

/** A failed connection in one sentence: Phantom answers a closed or declined popup with code 4001 "User rejected the request." */
function connectProblem(wallet: string, e: WalletError): string {
  const cause = (e.error ?? {}) as { code?: number; message?: string };
  const said = [e.message, cause.message].filter(Boolean).join(" ");
  if (cause.code === 4001 || e.name === "WalletWindowClosedError" || /reject|declin|denied|cancel|closed/i.test(said))
    return `${wallet} did not connect: the request was declined or its window was closed. Try again when you are ready.`;
  if (e.name === "WalletNotReadyError") return `${wallet} is not installed in this browser.`;
  if (e.name === "WalletWindowBlockedError") return `The browser blocked ${wallet}'s window: allow pop-ups for this site, then try again.`;
  return `${wallet} did not connect${said ? `: ${said.slice(0, 100)}` : "."} Try again, or choose another wallet.`;
}

const Ctx = createContext<BandSession | null>(null);
const GUEST_KEY = "greenroom.guest";

export function BandSessionProvider({ children }: { children: ReactNode }) {
  const { publicKey, wallet: chosen, connecting, select } = useWallet();
  const chosenName = chosen?.adapter.name ?? null;

  // A wallet remembered from an earlier visit reconnects by itself once the page runs (wallet-adapter's
  // autoConnect: silent, a trusted wallet answers without a window). Meanwhile the band pages say
  // "Reconnecting" instead of showing the connect screen; the static page hides its connect screen until
  // React takes over (layout.tsx). The page stops waiting when the wallet answers, when the visitor picks a
  // wallet, or after a few seconds; the attempt itself is left to the wallet.
  // (the ref is what the effects read: the first render's effects run before the state below catches up)
  const remembered = useRef<string | null>(null);
  const restoringNow = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const stopRestoring = useCallback(() => {
    restoringNow.current = false;
    setRestoring(false);
  }, []);
  useLayoutEffect(() => {
    try {
      remembered.current = JSON.parse(window.localStorage.getItem(WALLET_KEY) ?? "null") as string | null;
    } catch {
      /* storage blocked: nothing remembered */
    }
    restoringNow.current = !!remembered.current;
    setRestoring(restoringNow.current);
    document.documentElement.removeAttribute("data-wallet-remembered");
    const t = setTimeout(stopRestoring, RECONNECT_WAIT_MS);
    return () => clearTimeout(t);
  }, [stopRestoring]);

  // Every change of wallet after the page settled on one is the visitor's own choice (the modal, Cancel,
  // Disconnect, a failed attempt); a remembered wallet that registers a moment late is not.
  const picked = useRef(false);
  const lastName = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const was = lastName.current;
    lastName.current = chosenName;
    if (was === undefined || was === chosenName) return;
    if (was === null && !picked.current && chosenName === remembered.current) return;
    picked.current = true;
    stopRestoring();
  }, [chosenName, stopRestoring]);
  // a remembered wallet that opens by link (Phantom or Solflare in Safari on a phone) needs a tap: it does not reconnect by itself
  const needsTap = chosen?.readyState === WalletReadyState.Loadable && chosenName !== MOBILE_WALLET_ADAPTER;
  useEffect(() => {
    if (publicKey || needsTap) stopRestoring();
  }, [publicKey, needsTap, stopRestoring]);

  // The visitor switches to another account inside the wallet. One that has approved this site before arrives by
  // itself. For any other, Phantom and Solflare only say "no account", and wallet-adapter then lets the wallet go: ask
  // the wallet for the account it is on now, as Phantom's own guide says to, instead of leaving the visitor disconnected.
  const switching = useRef(false);
  const followAccount = usePickAgain(useCallback(() => {
    switching.current = true;
    picked.current = true;
  }, []));

  // What the wallet is doing: reconnecting by itself, or waiting for the visitor to unlock it and approve.
  // Nothing here cancels a wallet the visitor asked: only their Cancel does.
  const attempt = useRef<ConnectWait | null>(null);
  const [connectWait, setConnectWait] = useState<ConnectWait | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  useEffect(() => {
    if (connecting && chosenName) {
      if (attempt.current?.wallet === chosenName) return;
      const silent = restoringNow.current && !picked.current && chosenName === remembered.current;
      attempt.current = { wallet: chosenName, how: silent ? "silent" : switching.current ? "switched" : "asked" };
      switching.current = false;
      if (!silent) setConnectError(null);
      setConnectWait(attempt.current);
    } else if (attempt.current) {
      if (attempt.current.how === "silent") stopRestoring();
      attempt.current = null;
      setConnectWait(null);
    }
  }, [connecting, chosenName, stopRestoring]);
  // A wallet that says no (Phantom's popup closed or declined: 4001) has already been let go by wallet-adapter
  // and the button is usable again; say why in a sentence. A silent reconnect that fails is not news.
  useEffect(() => {
    const adapter = chosen?.adapter;
    if (!adapter) return;
    const onError = (e: WalletError) => {
      // Only the wallet's own doing: a visitor's Disconnect raises no error. And only an installed wallet: the web
      // wallet that Solflare opens without its extension says the same when the visitor closes its window.
      if (e.name === "WalletDisconnectedError") {
        if ("standard" in adapter) followAccount(adapter.name);
        return;
      }
      if (!CONNECT_ERRORS.has(e.name)) return;
      const silent = attempt.current ? attempt.current.how === "silent" : restoringNow.current && !picked.current && adapter.name === remembered.current;
      if (silent) return;
      setConnectError(connectProblem(adapter.name, e));
      takeConnectIntent(); // the click that asked is spent: a later connect stays where it happens
    };
    adapter.on("error", onError);
    return () => {
      adapter.off("error", onError);
    };
  }, [chosen?.adapter, followAccount]);
  useEffect(() => {
    if (publicKey) setConnectError(null);
  }, [publicKey]);
  const dismissConnectError = useCallback(() => setConnectError(null), []);

  // The visitor's way out of a wallet that does not answer (locked, its window lost or never shown): forget the
  // choice, so the button reads "Connect wallet" and any wallet can be picked again.
  const cancelConnect = useCallback(() => {
    picked.current = true;
    stopRestoring();
    setConnectError(null);
    takeConnectIntent();
    select(null);
  }, [select, stopRestoring]);

  // A wallet listed for download (Backpack, OKX, Jupiter, or Phantom when not installed): choosing it opens its
  // download page at once, and the choice is forgotten so the button reads "Connect wallet" again. One remembered
  // from an earlier visit is forgotten quietly, once the page stops waiting for it: an extension can register a
  // moment late, and Phantom's own entry is replaced by the Phantom that registers through the Wallet Standard.
  useEffect(() => {
    if (chosen?.readyState !== WalletReadyState.NotDetected) return;
    if (picked.current) window.open(chosen.adapter.url, "_blank", "noopener");
    else if (restoringNow.current) return;
    select(null);
  }, [chosen, restoring, select]);
  const wallet = publicKey?.toBase58() ?? null;
  const [guest, setGuestState] = useState(false);
  // the profiles of the wallet they were read for: after an account switch in the wallet the old ones never show
  const [loaded, setLoaded] = useState<{ wallet: string; profile: BandAccount | null; venue: VenueAccount | null } | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [runAuthority, setRunAuthority] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    try {
      setGuestState(window.sessionStorage.getItem(GUEST_KEY) === "1");
    } catch {
      /* storage blocked: guest mode lasts for this page view only */
    }
    let alive = true;
    const load = () => void getRun().then((r) => alive && setRunAuthority(r?.band.authority ?? null));
    load();
    // the bundled recording never changes; only a local run in progress is worth asking again
    const t = setInterval(() => !isStaticMode() && !document.hidden && load(), 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const setGuest = useCallback((on: boolean) => {
    setGuestState(on);
    try {
      if (on) window.sessionStorage.setItem(GUEST_KEY, "1");
      else window.sessionStorage.removeItem(GUEST_KEY);
    } catch {
      /* in-memory only */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    if (!publicKey) return;
    // The Anchor client loads in the browser only: its CommonJS build cannot be
    // evaluated while the shell renders on the server.
    import("@/lib/greenroom")
      .then(({ bandPda, venuePda, fetchBand, fetchVenue }) =>
        Promise.all([fetchBand(bandPda(publicKey).toBase58()), fetchVenue(venuePda(publicKey).toBase58())])
      )
      .then(([p, v]) => {
        if (!alive) return;
        // a wallet is a band, a venue, or new (both null): set together so pages never see a half answer
        setLoaded({ wallet: publicKey.toBase58(), profile: p, venue: v });
        setProfileError(null);
      })
      .catch((e) => {
        if (!alive) return;
        // A busy or unreachable RPC is not "no band": keep loading and try again.
        setProfileError((e as Error).message.slice(0, 160));
        retry = setTimeout(() => setTick((n) => n + 1), 5000);
      });
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [publicKey, tick]);

  // A different wallet starts from scratch.
  useEffect(() => {
    setProfileError(null);
  }, [publicKey]);
  const mine = !!wallet && loaded?.wallet === wallet;
  const profile = mine ? loaded.profile : undefined;
  const venue = mine ? loaded.venue : undefined;

  // the demo band and the wallet's own band never mix: the demo wins while it is open
  const authority = guest ? runAuthority : wallet;
  return (
    <Ctx.Provider value={{ wallet, guest, setGuest, authority, profile, profileError, venue, refreshProfile: () => setTick((n) => n + 1), runAuthority, reconnecting: !wallet && restoring, connectWait, connectError, dismissConnectError, cancelConnect }}>
      {children}
    </Ctx.Provider>
  );
}

/** Where "the tour" is: the demo band's dashboard while the demo is open, else the wallet's own. */
export function useDashboardHref(): string {
  return useBandSession().guest ? "/demo" : "/dashboard";
}

export function useBandSession(): BandSession {
  const s = useContext(Ctx);
  if (!s) throw new Error("useBandSession outside BandSessionProvider");
  return s;
}

/** Shown while a remembered wallet reconnects; never a dead end. */
export function Reconnecting() {
  const { cancelConnect } = useBandSession();
  const { setVisible } = useWalletModal();
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <p className="muted">Reconnecting your wallet… If your wallet asks you to approve or unlock, do that now.</p>
      <button
        className="btn outline"
        style={{ marginTop: 12 }}
        onClick={() => {
          cancelConnect();
          setVisible(true);
        }}
      >
        Cancel and choose a wallet
      </button>
    </div>
  );
}
