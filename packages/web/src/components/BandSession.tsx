"use client";

import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { BandAccount, VenueAccount } from "@/lib/greenroom";
import { getRun, isStaticMode } from "@/lib/run";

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
  /** A wallet used here before is reconnecting: do not flash the connect screen. */
  reconnecting: boolean;
  /** The last connection attempt never finished (popup closed, wallet missing or locked). */
  connectStalled: boolean;
  /** Abandon a hanging connection attempt and forget the remembered wallet. */
  cancelConnect: () => void;
}

/** How long a connection attempt may hang before the page stops waiting for it. */
const CONNECT_TIMEOUT_MS = 8000;

const Ctx = createContext<BandSession | null>(null);
const GUEST_KEY = "greenroom.guest";

export function BandSessionProvider({ children }: { children: ReactNode }) {
  const { publicKey, wallet: remembered, connecting, disconnect, select } = useWallet();
  // auto-connect takes a moment after load; give a remembered wallet that long
  const [grace, setGrace] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setGrace(false), 2500);
    return () => clearTimeout(t);
  }, []);

  // A connection attempt that never resolves (the wallet's popup was closed or
  // blocked, the wallet is locked or not installed, the page is not secure)
  // must not hold the page hostage: after a few seconds stop waiting, forget
  // the remembered wallet so auto-connect does not retry it, and show the
  // connect screen again with a note.
  const [connectStalled, setConnectStalled] = useState(false);
  const cancelConnect = useCallback(() => {
    setConnectStalled(true);
    setGrace(false);
    void disconnect().catch(() => undefined);
    select(null);
    try {
      window.localStorage.removeItem("walletName");
    } catch {
      /* storage blocked */
    }
  }, [disconnect, select]);
  useEffect(() => {
    if (!connecting) return;
    setConnectStalled(false);
    const t = setTimeout(cancelConnect, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [connecting, cancelConnect]);
  useEffect(() => {
    if (publicKey) setConnectStalled(false);
  }, [publicKey]);
  // A wallet listed for download (Backpack, OKX, Jupiter when not installed): choosing it opens its
  // download page at once, and the choice is forgotten so the button reads "Connect wallet" again.
  // One remembered from an earlier visit is forgotten quietly, after the moment an installed wallet
  // takes to register and replace the listing.
  const loadedWith = useRef(remembered?.adapter.name ?? null);
  useEffect(() => {
    if (remembered?.readyState !== WalletReadyState.NotDetected) return;
    const chosenNow = remembered.adapter.name !== loadedWith.current;
    loadedWith.current = null;
    if (chosenNow) window.open(remembered.adapter.url, "_blank", "noopener");
    const t = setTimeout(
      () => {
        select(null);
        try {
          window.localStorage.removeItem("walletName");
        } catch {
          /* storage blocked */
        }
      },
      chosenNow ? 0 : 1500,
    );
    return () => clearTimeout(t);
  }, [remembered, select]);
  const wallet = publicKey?.toBase58() ?? null;
  const [guest, setGuestState] = useState(false);
  const [profile, setProfile] = useState<BandAccount | null | undefined>(undefined);
  const [venue, setVenue] = useState<VenueAccount | null | undefined>(undefined);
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
    if (!publicKey) {
      setProfile(undefined);
      setVenue(undefined);
      return;
    }
    // The Anchor client loads in the browser only: its CommonJS build cannot be
    // evaluated while the shell renders on the server.
    import("@/lib/greenroom")
      .then(({ bandPda, venuePda, fetchBand, fetchVenue }) =>
        Promise.all([fetchBand(bandPda(publicKey).toBase58()), fetchVenue(venuePda(publicKey).toBase58())])
      )
      .then(([p, v]) => {
        if (!alive) return;
        // a wallet is a band, a venue, or new (both null): set together so pages never see a half answer
        setVenue(v);
        setProfile(p);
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
    setProfile(undefined);
    setVenue(undefined);
    setProfileError(null);
  }, [publicKey]);

  // the demo band and the wallet's own band never mix: the demo wins while it is open
  const authority = guest ? runAuthority : wallet;
  return (
    <Ctx.Provider value={{ wallet, guest, setGuest, authority, profile, profileError, venue, refreshProfile: () => setTick((n) => n + 1), runAuthority, reconnecting: !wallet && !connectStalled && (connecting || (grace && !!remembered && remembered.readyState !== WalletReadyState.NotDetected)), connectStalled, cancelConnect }}>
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
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <p className="muted">Reconnecting your wallet… If your wallet asks you to approve or unlock, do that now.</p>
      <button className="btn outline" style={{ marginTop: 12 }} onClick={cancelConnect}>
        Cancel and choose a wallet
      </button>
    </div>
  );
}
