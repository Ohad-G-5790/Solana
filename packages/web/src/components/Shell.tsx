"use client";

import { pollVisible } from "@/lib/poll";
import { DemoNotice } from "./DemoNotice";
import { WalletButton } from "./WalletButton";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { pendingItems } from "@/lib/approvals";
import { CLUSTER, SIGNUP_URL } from "@/lib/config";
import { takeConnectIntent } from "@/lib/connect-intent";
import { short } from "@/lib/format";
import { HOME_TITLE } from "@/lib/site";
import { getApprovals, getRun } from "@/lib/run";
import { loadVenueDemo } from "@/lib/venue-demo";
import { Reconnecting, useBandSession } from "./BandSession";
import { ConnectScreen } from "./Connect";
import { ConnectAndGo } from "./ConnectAndGo";
import { CurrencySwitch } from "./Currency";
import { ConnectBanner } from "./ConnectBanner";
import { FollowX } from "./FollowX";
import { LegalLinks } from "./LegalLinks";
import { useSignedUp } from "./Signup";

/** Pages about one band: they need a connected wallet, or the band demo. */
const BAND_PAGES = ["/dashboard", "/approvals", "/band", "/feed", "/funds"];
/** The main page: greenroomtours.com itself (/home is its old address). */
const LANDING = ["/", "/home"];
/** Where a new wallet says whether it is an artist or a venue and registers. */
const SETUP = "/setup";
/** A venue wallet's own page. */
const VENUE = "/venue";
/** The venue demo: an app of its own, under one address. */
const VENUE_DEMO = "/venue-demo";
/** Pages that look the same for everyone, wallet or demo: no app menu. */
const ALWAYS_PUBLIC = ["/privacy", "/impressum", "/faq", "/capstone", "/capstone/demo", "/start"];

type NavItem = { href: string; label: string; icon: ReactNode };

const ICONS = {
  dashboard: <path d="M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" />,
  approvals: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.8 2.8L16.5 9.5" />,
  venues: <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  planner: <path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" />,
  record: <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" />,
  feed: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />,
  funds: <path d="M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M16 13.5h.01" />,
  agent: <path d="M12 3v3M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM9.5 13h.01M14.5 13h.01M9 16.5h6" />,
  nights: <path d="M4 6h16v14H4zM4 10h16M9 3v4M15 3v4" />,
  venue: <path d="M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6" />,
};

const bandNav = (dashboard: string): NavItem[] => [
  { href: dashboard, label: "Dashboard", icon: ICONS.dashboard },
  { href: "/approvals", label: "Approvals", icon: ICONS.approvals },
  { href: "/venues", label: "Venues", icon: ICONS.venues },
  { href: "/planner", label: "Route planner", icon: ICONS.planner },
  { href: "/band", label: "Band record", icon: ICONS.record },
  { href: "/feed", label: "Agent feed", icon: ICONS.feed },
  { href: "/funds", label: "Funds", icon: ICONS.funds },
  { href: "/capstone", label: "USDC escrow", icon: ICONS.nights },
  { href: "/agents", label: "Your agents", icon: ICONS.agent },
];

const VENUE_DEMO_NAV: NavItem[] = [
  { href: VENUE_DEMO, label: "Dashboard", icon: ICONS.dashboard },
  { href: `${VENUE_DEMO}/nights`, label: "Nights", icon: ICONS.nights },
  { href: `${VENUE_DEMO}/funds`, label: "Funds", icon: ICONS.funds },
  { href: `${VENUE_DEMO}/agent`, label: "Your agent", icon: ICONS.agent },
];

/** Dashboards: marked only on their own address, not on every page under it. */
const ROOTS = new Set(["/dashboard", "/demo", VENUE_DEMO]);

/** The browser tab says where you are: "Approvals · Greenroom". */
// the same titles the static pages carry (their layouts' metadata), for pages the app switches to in the browser
const TITLES: Record<string, string> = {
  "/dashboard": "Your dashboard",
  "/demo": "Demo band",
  "/privacy": "Privacy policy",
  "/faq": "Questions and answers",
  "/impressum": "Impressum",
  "/approvals": "Approvals",
  "/venues": "Venues",
  "/planner": "Route planner",
  "/band": "Band record",
  "/feed": "Agent feed",
  "/funds": "Funds",
  "/agents": "Your agents",
  "/agents/new": "Create your agent",
  "/tour/new": "Plan your tour",
  "/tour/reorganize": "Reorganize the tour",
  "/venue-demo": "Venue demo",
  "/venue-demo/nights": "Nights · Venue demo",
  "/venue-demo/funds": "Funds · Venue demo",
  "/venue-demo/agent": "Your agent · Venue demo",
  "/venue": "Your venue",
  "/setup": "Set up",
  "/show": "Show",
  "/capstone": "USDC show escrow",
  "/start": "Start here",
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
  const [venueName, setVenueName] = useState<string | null>(null);

  const landing = LANDING.includes(path);
  const venueDemo = path === VENUE_DEMO || path.startsWith(`${VENUE_DEMO}/`);
  // the band demo, with or without a wallet connected: the wallet's own pages wait until the visitor leaves it;
  // /dashboard is always the wallet's own
  const bandDemo = !venueDemo && path !== "/dashboard" && (session.guest || path === "/demo");
  const demo = bandDemo || venueDemo;
  const dashboard = bandDemo ? "/demo" : "/dashboard";

  useEffect(() => {
    const t = landing ? null : TITLES[path];
    document.title = t ? `${t} · Greenroom` : HOME_TITLE;
  }, [path, landing]);
  useEffect(() => {
    let alive = true;
    if (bandDemo) void getRun().then((r) => alive && setDemoName(r?.band.name ?? null));
    if (venueDemo) void loadVenueDemo().then((d) => alive && setVenueName(d?.name ?? null));
    return () => {
      alive = false;
    };
  }, [bandDemo, venueDemo]);

  // A Connect wallet click (main page, demo banner, top bar) leads to the wallet's own dashboard once it connects;
  // disconnecting from the wallet menu leaves the wallet's pages for the main page.
  const lastWallet = useRef<string | null>(null);
  useEffect(() => {
    const was = lastWallet.current;
    lastWallet.current = session.wallet;
    if (session.wallet && !was) {
      const to = takeConnectIntent();
      // the demo band's own account is not "your" band: the demo banner says so and stays
      if (!to || session.wallet === session.runAuthority) return;
      if (session.guest) session.setGuest(false);
      router.push(to);
    } else if (!session.wallet && was && !demo && !landing && !ALWAYS_PUBLIC.includes(path)) {
      router.push("/");
    }
  }, [session, demo, landing, path, router]);

  // on a phone the menu is one row that scrolls sideways: keep the current page in view
  useEffect(() => {
    const a = document.querySelector<HTMLElement>(".nav a.active");
    if (a && window.innerWidth <= 560) a.scrollIntoView({ inline: "center", block: "nearest" });
  }, [path]);

  const leaveDemo = () => {
    session.setGuest(false);
    router.push(session.wallet ? "/dashboard" : "/");
  };
  const ownRun = !!session.authority && session.authority === session.runAuthority;
  useEffect(() => {
    let alive = true;
    if (!ownRun || venueDemo) {
      setWaiting(0);
      return;
    }
    const load = () => void getApprovals().then((a) => alive && setWaiting(pendingItems(a).length));
    load();
    const stopPoll = pollVisible(load, 4000);
    return () => {
      alive = false;
      stopPoll();
    };
  }, [ownRun, venueDemo]);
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
  // Funds is for venues too
  const toVenue = isVenue && bandPage && !otherBand && path !== "/funds";
  useEffect(() => {
    if (needsSetup) router.replace(SETUP);
    else if (toVenue) router.replace(VENUE);
  }, [needsSetup, toVenue, router]);
  const inApp = demo || !!session.wallet;

  // ---------- the public pages: the main page, the legal pages, and anything opened without a wallet ----------
  if (landing || ALWAYS_PUBLIC.includes(path) || !inApp)
    return (
      <div className="public">
        <header className="public-top">
          <Link href="/" className="brand">
            <span className="dot" /> Greenroom
          </Link>
          <nav className="top-links" aria-label="On this page">
            {landing ? (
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
              landing ? (
                <a href="#join" className="btn primary small hide-phone">
                  Get updates
                </a>
              ) : (
                // with a wallet, "Your dashboard" needs the room on a phone; the page's foot has the sign-up
                <Link href="/#join" className={`btn primary small ${session.wallet || path === "/start" || path.startsWith("/capstone") ? "hide-phone" : ""}`}>
                  Get updates
                </Link>
              )
            ) : null}
            {session.wallet ? (
              <Link href="/dashboard" className={`btn small ${SIGNUP_URL && !signedUp ? "outline" : "primary"}`}>
                Your dashboard
              </Link>
            ) : session.reconnecting || bandPage ? null : landing ? (
              // the main page's connect opens the dashboard; on a public tool (venues, planner, FAQ) the visitor stays where they are
              <ConnectAndGo>Connect wallet</ConnectAndGo>
            ) : (
              // a band page shows the connect screen with its own button: one call to action at a time
              <WalletButton>Connect wallet</WalletButton>
            )}
          </div>
        </header>
        <main className="public-main">{bandPage && !inApp ? session.reconnecting ? <Reconnecting /> : <ConnectScreen /> : children}</main>
      </div>
    );

  // ---------- the app: a demo (band or venue) or the wallet's own pages ----------
  // reorganizing is part of the tour: the dashboard stays marked
  const navPath = path === "/tour/reorganize" ? dashboard : path;
  const who = session.wallet ? (session.profile ? session.profile.name : session.venue ? session.venue.name : short(session.wallet)) : null;
  // only items that lead somewhere: no band pages for a venue-only wallet or during setup;
  // Approvals while something waits (or in the demo, where the decisions are the story)
  const venueOnly = !demo && !!session.venue && session.profile === null;
  const navItems = venueDemo
    ? VENUE_DEMO_NAV
    : (path === SETUP ? [] : session.venue && !demo ? [{ href: VENUE, label: "Your venue", icon: ICONS.venue }, ...bandNav(dashboard)] : bandNav(dashboard)).filter((n) => {
        if (venueOnly && n.href !== "/funds" && (n.href === dashboard || BAND_PAGES.includes(n.href))) return false;
        if (n.href === "/approvals") return bandDemo || ownRun || waiting > 0 || path === "/approvals";
        return true;
      });
  const active = (href: string) => navPath === href || (!ROOTS.has(href) && navPath.startsWith(`${href}/`));
  const back = session.wallet ? (session.profile ? "Back to your band" : session.venue ? "Back to your venue" : "Back to your wallet") : "Back to main page";
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" className="brand" title="Back to the main page">
          <span className="dot" /> Greenroom
        </Link>
        <nav className="nav">
          {navItems.map((n) => (
            <Link key={n.href} href={n.href} className={active(n.href) ? "active" : ""}>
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
            {venueDemo ? (
              <p>
                <b>You are exploring the demo venue{venueName ? `, ${venueName}` : ""}.</b>{" "}
                <span className="banner-detail">
                  How a venue sees Greenroom: band agents ask, your agent answers by your rules, the deal and the money run on Solana. No wallet needed.
                </span>
              </p>
            ) : (
              <p>
                <b>You are exploring the demo band{demoName ? `, ${demoName}` : ""}.</b>{" "}
                <span className="banner-detail">
                  A real tour the agents booked on Solana {CLUSTER}.{" "}
                  {session.wallet ? "Your wallet stays connected; your own band is one click away." : "No wallet needed: look around freely."}
                </span>
              </p>
            )}
            <div className="demo-actions">
              <CurrencySwitch />
              {venueDemo ? (
                <Link href="/" className="btn outline small">
                  Back to main page
                </Link>
              ) : (
                <button className="btn outline small" onClick={leaveDemo}>
                  {back}
                </button>
              )}
            </div>
          </div>
        ) : null}
        {/* the planner has its own wallet button in the demo: one call to action at a time */}
        {demo && !path.startsWith("/tour") ? <ConnectBanner kind={venueDemo ? "venue" : "band"} /> : null}
        {/* the email sign-up, in the demos and with a wallet alike (not while planning a tour or setting up: one task at a time) */}
        {demo && !(path.startsWith("/tour") || path === "/agents/new" || path === `${VENUE_DEMO}/agent`) ? <DemoNotice /> : null}
        {demo ? null : (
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
              <WalletButton>{session.wallet ? undefined : "Connect wallet"}</WalletButton>
            </div>
          </div>
        )}
        {!demo && !(path.startsWith("/tour") || path === SETUP || path === "/agents/new") ? <DemoNotice /> : null}
        {needsSetup ? <p className="muted">Opening your setup…</p> : toVenue ? <p className="muted">Opening your venue…</p> : children}
      </main>
    </div>
  );
}
