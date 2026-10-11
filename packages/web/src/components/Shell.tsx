"use client";

import { DemoNotice } from "./DemoNotice";
import { WalletButton } from "./WalletButton";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { pendingItems } from "@/lib/approvals";
import { CLUSTER, SIGNUP_URL } from "@/lib/config";
import { short } from "@/lib/format";
import { HOME_TITLE } from "@/lib/site";
import { getApprovals, getRun } from "@/lib/run";
import { Reconnecting, useBandSession } from "./BandSession";
import { ConnectScreen } from "./Connect";
import { Landing } from "./Landing";
import { CurrencySwitch } from "./Currency";
import { ConnectBanner } from "./ConnectBanner";
import { FollowX } from "./FollowX";
import { LegalLinks } from "./LegalLinks";
import { useSignedUp } from "./Signup";

/** Pages that are about one band; they need a connected wallet (or demo mode). */
const BAND_PAGES = ["/", "/approvals", "/band", "/feed"];

/** The main page (the pitch): "/" for visitors, "/home" for anyone already inside the app. */
const HOME = "/home";
/** Where a new wallet says whether it is an artist or a venue and registers. */
const SETUP = "/setup";
/** A venue wallet's own page. */
const VENUE = "/venue";
/** Pages that look the same for everyone, wallet or demo band: no app menu, no band banner. */
const ALWAYS_PUBLIC = ["/venue-demo", "/privacy", "/impressum", "/faq"];

const NAV: { href: string; label: string; icon: ReactNode }[] = [
  { href: "/", label: "Dashboard", icon: <path d="M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" /> },
  { href: "/approvals", label: "Approvals", icon: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.8 2.8L16.5 9.5" /> },
  { href: "/venues", label: "Venues", icon: <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" /> },
  { href: "/planner", label: "Route planner", icon: <path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" /> },
  { href: "/band", label: "Band record", icon: <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" /> },
  { href: "/feed", label: "Agent feed", icon: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" /> },
  { href: "/agents", label: "Your agents", icon: <path d="M12 3v3M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM9.5 13h.01M14.5 13h.01M9 16.5h6" /> },
];

const VENUE_ICON = <path d="M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6" />;

/** The browser tab says where you are: "Approvals · Greenroom". */
// the same titles the static pages carry (their layouts' metadata), for pages the app switches to in the browser
const TITLES: Record<string, string> = {
  "/": "Dashboard",
  "/demo": "Demo band",
  "/privacy": "Privacy policy",
  "/faq": "Questions and answers",
  "/impressum": "Impressum",
  "/approvals": "Approvals",
  "/venues": "Venues",
  "/planner": "Route planner",
  "/band": "Band record",
  "/feed": "Agent feed",
  "/agents": "Your agents",
  "/agents/new": "Create your agent",
  "/tour/new": "Plan your tour",
  "/tour/reorganize": "Reorganize the tour",
  "/venue-demo": "Venue demo",
  "/venue": "Your venue",
  "/setup": "Set up",
  "/show": "Show",
};

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const rawPath = usePathname();
  const path = rawPath.replace(/\/$/, "") || "/";
  const session = useBandSession();
  const signedUp = useSignedUp();
  const router = useRouter();
  const [waiting, setWaiting] = useState(0);
  const [demoName, setDemoName] = useState<string | null>(null);
  // the demo band, with or without a wallet connected: the wallet's own pages wait until the visitor leaves the demo
  const demo = session.guest;
  useEffect(() => {
    const visitorHome = (path === "/" && !session.wallet && !session.guest) || path === "/home";
    const t = visitorHome ? null : TITLES[path];
    document.title = t ? `${t} · Greenroom` : HOME_TITLE;
  }, [path, session.wallet, session.guest]);
  useEffect(() => {
    let alive = true;
    if (demo) void getRun().then((r) => alive && setDemoName(r?.band.name ?? null));
    return () => {
      alive = false;
    };
  }, [demo]);
  const leaveDemo = () => {
    session.setGuest(false);
    router.push("/");
  };
  const ownRun = !!session.authority && session.authority === session.runAuthority;
  useEffect(() => {
    let alive = true;
    if (!ownRun) {
      setWaiting(0);
      return;
    }
    const load = () => void getApprovals().then((a) => alive && setWaiting(pendingItems(a).length));
    load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ownRun]);
  const bandPage = BAND_PAGES.includes(path) || path.startsWith("/tour");
  // A wallet with no band profile sets one up before any band page; another band's
  // page (?band= / ?authority=) can still be looked at. profile is only null after
  // the chain answered, on the client, so reading the URL here cannot break hydration.
  const otherBand = (() => {
    if (typeof window === "undefined") return false;
    const q = new URLSearchParams(window.location.search);
    const other = q.get("band") ?? q.get("authority");
    return !!other && other !== session.wallet;
  })();
  // a wallet that is a venue (and not a band) goes to its venue page instead
  const isVenue = !demo && !!session.wallet && session.profile === null && !!session.venue;
  const needsSetup = !demo && !!session.wallet && session.profile === null && session.venue === null && bandPage && !otherBand;
  const toVenue = isVenue && bandPage && !otherBand;
  useEffect(() => {
    if (needsSetup) router.replace(SETUP);
    else if (toVenue) router.replace(VENUE);
  }, [needsSetup, toVenue, router]);
  const home = path === HOME;
  const inApp = !!session.wallet || session.guest;
  // Visitors see the pitch, not the app: the menu appears once a wallet connects or they explore the demo band.
  // Anyone can come back to the pitch at /home (the logo), wallet or not.
  // the pitch (and its sign-up) is on this page: the bar's "Get updates" scrolls to it
  const landingShown = home || (!inApp && bandPage && !session.reconnecting && !path.startsWith("/tour"));
  if (home || !inApp || ALWAYS_PUBLIC.includes(path))
    return (
      <div className="public">
        <header className="public-top">
          <Link href={inApp ? HOME : "/"} className="brand">
            <span className="dot" /> Greenroom
          </Link>
          <nav className="top-links" aria-label="On this page">
            {bandPage || home ? (
              <>
                <a href="#why">Why Greenroom</a>
                <a href="#how">How it works</a>
                <a href="#partners">Partners</a>
                <a href="#faq">FAQ</a>
              </>
            ) : null}
          </nav>
          <div className="top-actions">
            <CurrencySwitch className="hide-phone" />
            <FollowX variant="icon" />
            {/* the email sign-up is the page's first ask: in the bar on every public page until this browser has signed up */}
            {SIGNUP_URL && !signedUp ? (
              landingShown ? (
                <a href="#join" className="btn primary small">
                  Get updates
                </a>
              ) : (
                <Link href={`${HOME}#join`} className="btn primary small">
                  Get updates
                </Link>
              )
            ) : null}
            {inApp ? (
              <Link href="/" className={`btn small ${SIGNUP_URL && !signedUp ? "outline" : "primary"}`}>
                {session.guest ? "Back to the demo" : "Your dashboard"}
              </Link>
            ) : session.reconnecting || path.startsWith("/tour") ? null : (
              // the connect screen on /tour has its own button: one call to action at a time
              <WalletButton>Connect wallet</WalletButton>
            )}
          </div>
        </header>
        <main className="public-main">
          {home ? (
            <Landing />
          ) : !bandPage ? (
            children
          ) : session.reconnecting ? (
            <Reconnecting />
          ) : path.startsWith("/tour") ? (
            // a visitor who wants to plan (e.g. "Plan a tour with it" on a new agent): say what it takes, never drop them on the pitch
            <ConnectScreen />
          ) : (
            <Landing />
          )}
        </main>
      </div>
    );
  // reorganizing is part of the tour: the dashboard stays marked
  const navPath = path === "/tour/reorganize" ? "/" : path;
  // the demo band cannot create tours: that takes your own wallet
  const gated = path.startsWith("/tour") && !session.wallet && !session.guest;
  const who = session.wallet ? (session.profile ? session.profile.name : session.venue ? session.venue.name : short(session.wallet)) : null;
  // only items that lead somewhere: no band pages for a venue-only wallet or during setup;
  // Approvals while something waits (or in the demo, where the decisions are the story)
  const venueOnly = !demo && !!session.venue && session.profile === null;
  const navItems = (path === SETUP ? [] : session.venue && !demo ? [{ href: VENUE, label: "Your venue", icon: VENUE_ICON }, ...NAV] : NAV).filter((n) => {
    if (venueOnly && BAND_PAGES.includes(n.href)) return false;
    if (n.href === "/approvals") return demo || ownRun || waiting > 0 || path === "/approvals";
    return true;
  });
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href={HOME} className="brand" title="Back to the main page">
          <span className="dot" /> Greenroom
        </Link>
        <nav className="nav">
          {navItems.map((n) => (
            <Link key={n.href} href={n.href} className={navPath === n.href || (n.href !== "/" && navPath.startsWith(n.href)) ? "active" : ""}>
              <NavIcon>{n.icon}</NavIcon>
              {n.label}
              {n.href === "/approvals" && waiting > 0 ? (
                <span className="count" aria-label={`${waiting} waiting for you`}>
                  {waiting}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <FollowX className="sidebar-x" />
          <LegalLinks />
        </div>
      </aside>
      <main className="main">
        {demo ? (
          <div className="demo-banner" role="region" aria-label="Live demo">
            <div className="demo-tags">
              <span className="live-badge">
                <i aria-hidden /> Live demo
              </span>
              <span className="net-badge">Solana {CLUSTER}</span>
            </div>
            <p>
              <b>You are exploring the demo band{demoName ? `, ${demoName}` : ""}.</b>{" "}
              <span className="banner-detail">
                A real tour the agents booked on Solana {CLUSTER}.{" "}
                {session.wallet ? "Your wallet stays connected; your own band is one click away." : "No wallet needed: look around freely."}
              </span>
            </p>
            <div className="demo-actions">
              <CurrencySwitch />
              <button className="btn outline small" onClick={leaveDemo}>
                {session.wallet ? (session.profile ? "Back to your band" : session.venue ? "Back to your venue" : "Back to your wallet") : "Leave demo"}
              </button>
            </div>
          </div>
        ) : null}
        {/* the planner has its own wallet button in the demo: one call to action at a time */}
        {path.startsWith("/tour") || path === SETUP ? null : <ConnectBanner />}
        {/* the email sign-up, in the demo and with a wallet alike (not while planning a tour or setting up: one task at a time) */}
        {path.startsWith("/tour") || path === SETUP ? null : <DemoNotice />}
        {demo ? null : (
          <>
            <div className="topbar">
              <div className="status">
                <span className="net-badge">
                  <i aria-hidden /> Live on Solana {CLUSTER}
                </span>
                {who ? (
                  <span className="small">
                    Signed in as <b>{who}</b>
                  </span>
                ) : null}
              </div>
              <div className="row" style={{ gap: 10 }}>
                <CurrencySwitch />
                {/* the connect screen has its own button; one call to action at a time */}
                {gated ? null : <WalletButton>{session.wallet ? undefined : "Connect wallet"}</WalletButton>}
              </div>
            </div>
          </>
        )}
        {gated ? session.reconnecting ? <Reconnecting /> : <ConnectScreen /> : needsSetup ? <p className="muted">Opening your setup…</p> : toVenue ? <p className="muted">Opening your venue…</p> : children}
      </main>
    </div>
  );
}
