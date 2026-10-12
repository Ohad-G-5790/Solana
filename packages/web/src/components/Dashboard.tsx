"use client";

import { pollVisible } from "@/lib/poll";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useBandSession } from "@/components/BandSession";
import { useMoney } from "@/components/Currency";
import { RegisterBand } from "@/components/Connect";
import { WalletPanel } from "@/components/WalletPanel";
import { Feed, showsFeed } from "@/components/Feed";
import { loadStory } from "@/lib/story";
import { fetchLiveTour, recentShowAccounts } from "@/lib/chain-live";
import { DriveNote, Itinerary, type ItineraryStop } from "@/components/Itinerary";
import { RouteMap, type MapStop } from "@/components/RouteMap";
import { HealthBadge, ShowCard, until } from "@/components/ShowCard";
import { approvalsFromMessages, pendingItems, type ApprovalsView, type ApprovalView } from "@/lib/approvals";
import { CLUSTER, explorerUrl, POLL_MS, DEMO_DAY_SEC, FANS_PER_TICKET } from "@/lib/config";
import { isRateLimit } from "@/lib/rpc";
import { fans } from "@/lib/format";
import { totalEuro, type Scale } from "@/lib/money";
import { chainTime, fetchShows, type ShowAccount } from "@/lib/greenroom";
import { bandTake, showView } from "@/lib/health";
import { lostDates } from "@/lib/reorganize";
import { getApprovals, getFeed, getRun, getWorld, isStaticMode, type FeedMessage, type RunSummary, type WorldCity, type WorldVenue } from "@/lib/run";
import { ReplayBar } from "@/components/ReplayBar";
import { useReplay } from "@/components/useReplay";
import { heldLamports, replayShows } from "@/lib/replay";

/**
 * A band's tour at a glance: /dashboard for the connected wallet's band, /demo
 * for the demo band (the two never mix), ?band= for any band's tour.
 */
export function Dashboard({ demo = false }: { demo?: boolean }) {
  const session = useBandSession();
  const fmt = useMoney();
  // The band this page is about: the connected wallet, or the demo band (?band= overrides for links).
  const [paramBand] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("band")));
  const authority = paramBand ?? (demo ? session.runAuthority : session.authority);
  const [run, setRun] = useState<RunSummary | null | undefined>(undefined);
  const [accounts, setAccounts] = useState<Map<string, ShowAccount | null>>(new Map());
  const [world, setWorld] = useState<{ cities: WorldCity[]; venues: WorldVenue[] }>({ cities: [], venues: [] });
  const [approvals, setApprovals] = useState<ApprovalsView | null>(null);
  const [now, setNow] = useState(0); // set from the chain clock on first poll
  const [rpcError, setRpcError] = useState<string | null>(null);

  // The demo band's play button: the recorded tour replayed in about a minute (lib/replay.ts).
  const [events, setEvents] = useState<FeedMessage[] | null>(null);
  useEffect(() => {
    if (!demo) return;
    let alive = true;
    void getFeed(0, 5000).then((m) => alive && setEvents(m));
    return () => {
      alive = false;
    };
  }, [demo]);
  const replay = useReplay(demo ? events : null);

  useEffect(() => {
    let alive = true;
    let first = true;
    const load = async () => {
      if (!authority) return;
      const bundled = await getRun();
      if (!alive) return;
      // Paint the recorded run right away; chain reads below only refresh it.
      if (first && bundled?.band.authority === authority) setRun((cur) => cur ?? bundled);
      first = false;
      // The recorded/local run belongs to one band; any other band's tour comes
      // straight from chain state. Live mode on static hosting does the same for
      // the run's band, so a run executing anywhere is visible as it happens.
      const ownRun = bundled?.band.authority === authority;
      let r: RunSummary | null = ownRun ? bundled : null;
      if (!ownRun || isStaticMode() || paramBand) {
        try {
          const live = await fetchLiveTour(authority);
          // the recorded run's own tour keeps its story (cluster, shows, replacements, feed);
          // a newer tour of the same band (booked after the recording) is shown as live
          if (live && live.shows.length) r = ownRun && bundled && live.tour === bundled.tour ? bundled : live;
        } catch (e) {
          // chain unreachable or busy: keep what we have and say so
          if (alive) setRpcError(describeRpcError(e));
          if (!ownRun) {
            setRun((cur) => (cur === undefined ? null : cur));
            return;
          }
        }
      }
      if (!alive) return;
      setRun(r);
      if (ownRun) void getApprovals().then((a) => alive && setApprovals(a));
      else setApprovals(null);
      if (r && r.shows.length) {
        try {
          // a tour read from chain state just now brought its show accounts along: no second read
          const addrs = r.shows.map((s) => s.show);
          const accts = (r.cluster === "live" ? recentShowAccounts(addrs) : null) ?? (await fetchShows(addrs));
          if (alive) {
            setAccounts(accts);
            setRpcError(null);
          }
        } catch (e) {
          if (alive) setRpcError(describeRpcError(e));
        }
      }
      try {
        setNow(await chainTime());
      } catch {
        setNow(Math.floor(Date.now() / 1000));
      }
    };
    void load();
    void getWorld().then((w) => alive && setWorld(w));
    const stopPoll = pollVisible(load, POLL_MS);
    // count seconds only once the chain clock is known (0 means "not yet")
    const tick = setInterval(() => setNow((n) => (n ? n + 1 : 0)), 1000);
    return () => {
      alive = false;
      stopPoll();
      clearInterval(tick);
    };
  }, [authority, paramBand]);

  // while the replay shows, the shows and the clock come from the recording, not from the chain
  const replayR = run && run.cluster !== "live" ? replay.r : null;
  const clock = replayR !== null ? Math.floor(replayR / 1000) : now;
  const views = useMemo(() => {
    if (!run) return [];
    const order = (a: { day: number; replaces?: string }, b: { day: number; replaces?: string }) => a.day - b.day || (a.replaces ? 1 : -1);
    if (replayR !== null && events) {
      return replayShows(run.shows, events, replayR)
        .sort(order)
        .map((s) => {
          const v = showView(s, undefined, Math.floor(replayR / 1000));
          return { ...v, escrowLamports: heldLamports(v) };
        });
    }
    return [...run.shows].sort(order).map((s) => showView(s, accounts.get(s.show), now));
  }, [run, accounts, now, replayR, events]);
  const venueById = useMemo(() => new Map(world.venues.map((v) => [v.id, v])), [world.venues]);

  // the wallet's own band; never while the demo is open (the demo band and the wallet stay apart)
  const isWalletBand = !demo && !session.guest && !!session.wallet && authority === session.wallet;
  const panel = isWalletBand ? <WalletPanel /> : null;
  if (isWalletBand && session.profile === null)
    return (
      <>
        {panel}
        <RegisterBand />
      </>
    );
  if (isWalletBand && session.profile === undefined)
    return (
      <>
        {panel}
        <p className="muted">{session.profileError ? `Reading your band from ${CLUSTER}… (${describeRpcError(session.profileError)})` : "Reading your band…"}</p>
      </>
    );
  if (run === undefined) return <p className="muted">Loading the tour…</p>;
  if (!run && isWalletBand && session.profile)
    return (
      <>
        {rpcError ? <p className="small warn" style={{ marginBottom: 10 }}>{rpcError}</p> : null}
        <NoTourYet name={session.profile.name} authority={authority!} />
        {/* the next step first; wallet details below it */}
        <h2 style={{ margin: "28px 0 10px" }}>Your wallet</h2>
        {panel}
      </>
    );
  if (!run) {
    return (
      <div className="card">
        <h2>No tour yet</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          Nothing has been booked for this band yet. <Link href="/tour/new">Create a tour</Link> to get started.
        </p>
      </div>
    );
  }

  const nameOf = (id: string, fallback?: string) => venueById.get(id)?.name ?? fallback ?? id.replace(/-/g, " ");
  const where = (venueId: string, city: string) => {
    const v = venueById.get(venueId);
    const c = world.cities.find((x) => x.name === city);
    return { lat: v?.lat ?? c?.lat ?? 0, lng: v?.lng ?? c?.lng ?? 0 };
  };
  const byShow = new Map(views.map((v) => [v.run.show, v]));
  const shownApprovals = replayR !== null && events ? { items: approvalsFromMessages(events.filter((m) => m.at <= replayR)), writable: false, sent: [] } : approvals;
  const pending = pendingItems(shownApprovals);
  const items = shownApprovals?.items ?? [];
  const lastOf = (step: string) => [...items].reverse().find((i) => i.request.payload.step === step);
  const venuesItem = lastOf("venues");
  const routeItem = lastOf("route");

  // ---------- numbers ----------
  let sold = 0;
  let escrow = 0;
  let take = 0;
  // a tour read from chain state was booked by the band itself (wizard or its own agents), not a recording
  const live = run.cluster === "live";
  // Counts are fans and money is full scale everywhere (lib/money.ts): what a lamport stands for depends
  // on who priced the tour, the dashboard (inApp) or the agents (a recording, or a band's own agents).
  const inFans = live && !!run.inApp;
  const scale: Scale = inFans ? "app" : "agents";
  const money = (lamports: number) => fmt(totalEuro(lamports, scale));
  const count = { proposed: 0, onSale: 0, atRisk: 0, confirmed: 0, settled: 0, cancelled: 0 };
  for (const v of views) {
    if (v.state === "rejected") continue;
    sold += v.sold;
    escrow += v.escrowLamports;
    take += bandTake(v);
    if (v.state === "proposed") count.proposed++;
    if (v.state === "onSale") count.onSale++;
    if (v.health === "at-risk") count.atRisk++;
    if (v.state === "confirmed" || v.state === "settled") count.confirmed++;
    if (v.state === "settled") count.settled++;
    if (v.state === "cancelled") count.cancelled++;
  }

  // ---------- what needs the band ----------
  type Attention = { key: string; tone: "wait" | "risk" | "bad" | "info"; text: ReactNode; cta?: ReactNode };
  const attention: Attention[] = [];
  const missed: Attention[] = [];
  for (const i of pending) attention.push({ key: i.request.id, tone: "wait", text: <PendingLine item={i} />, cta: <Link className="btn primary small" href={`/approvals#${i.request.id}`}>Review</Link> });
  if (count.proposed)
    attention.push({
      key: "proposed",
      tone: "info", // nothing for the band to do: not the "waiting for you" green
      text: (
        <>
          {count.proposed} of {views.length} shows wait for their venue to sign. Venues answer within about 10 minutes; nothing for you to do.
        </>
      ),
    });
  for (const v of views) {
    if (v.health === "at-risk") attention.push({ key: v.run.show, tone: "risk", text: <><b>{v.run.city}</b> is at risk: {v.status.toLowerCase()}. If it misses, every fan is refunded automatically{live ? "" : " and you get replacement options"}.</>, cta: <Link className="btn outline small" href={`/show?address=${v.run.show}`}>Open</Link> });
    if (v.state === "cancelled") {
      const rep = v.run.replacedBy ? byShow.get(v.run.replacedBy) : undefined;
      const sameVenue = rep && rep.run.venue === v.run.venue;
      const item = {
        key: v.run.show,
        tone: (rep ? "info" : "bad") as "info" | "bad",
        text: rep ? (
          <>
            <b>{v.run.city}</b> missed its ticket target ({fans(v.sold)} of the {fans(v.required)} fans it needed); every fan was refunded.{" "}
            {sameVenue
              ? `The agent tried a smaller room at ${nameOf(rep.run.venue, rep.run.venueName)} the same night (${fans(rep.capacity)} fans):`
              : `The agent moved the night to ${nameOf(rep.run.venue, rep.run.venueName)}, ${rep.run.city}:`}{" "}
            <HealthBadge health={rep.health} />
          </>
        ) : (
          <>
            <b>{v.run.city}</b> missed its ticket target ({fans(v.sold)} of the {fans(v.required)} fans it needed); {v.sold > 0 ? "every fan was refunded" : "nobody had bought yet"}.
          </>
        ),
      };
      // a recording tells its story in one line; the details stay one click away
      if (live) attention.push(item);
      else missed.push(item);
    }
    if (v.state === "rejected" && !v.run.replaces) attention.push({ key: v.run.show, tone: "bad", text: <><b>{v.run.city}</b>: {nameOf(v.run.venue, v.run.venueName)} declined the proposal (the date was taken).</> });
    if (v.state === "rejected" && v.run.replaces) attention.push({ key: v.run.show, tone: "bad", text: <>The replacement in <b>{v.run.city}</b> was declined by the venue; that date is off.</> });
  }
  if (missed.length) {
    const refunded = views.filter((v) => v.state === "cancelled").reduce((n, v) => n + v.sold, 0);
    attention.unshift({
      key: "story",
      tone: "info",
      text: (
        <span className="story-line">
          <b>
            {count.settled} show{count.settled === 1 ? "" : "s"} played and paid out.
          </b>{" "}
          {missed.length} date{missed.length === 1 ? "" : "s"} missed the ticket target{refunded ? `, and ${fans(refunded)} fans got their money back automatically` : ""}; the agent tried a smaller room where one was free.
          <details className="story-details">
            <summary>What happened to each date</summary>
            <ul>
              {missed.map((m) => (
                <li key={m.key}>{m.text}</li>
              ))}
            </ul>
          </details>
        </span>
      ),
    });
  }

  // dates nothing is left on: the band can keep them (a smaller room, another room, a city nearby) or drop them
  const lost = lostDates(views.map((v) => ({ ...v.run, state: v.state, ticketsSold: v.sold, capacity: v.capacity })));
  const canReorganize = isWalletBand || ((demo || session.guest) && !paramBand && !live);
  if (lost.length && canReorganize)
    attention.splice(missed.length ? 1 : 0, 0, {
      key: "reorganize",
      tone: "wait",
      text: (
        <>
          <b>
            {lost.length} date{lost.length === 1 ? " is" : "s are"} off the tour
          </b>{" "}
          ({lost.map((l) => l.city).join(", ")}). Reorganize the tour: keep {lost.length === 1 ? "it" : "them"} in a smaller room, another room in town or a city
          nearby, or close the gap{isWalletBand ? "; one approval books it" : ""}.
        </>
      ),
      cta: (
        <Link className="btn primary small" href="/tour/reorganize">
          Reorganize the tour
        </Link>
      ),
    });

  // ---------- stepper ----------
  const steps = live
    ? [
        { label: "Route approved", n: views.length, done: true },
        { label: "Venues signed", n: views.length - count.proposed - views.filter((v) => v.state === "rejected").length, done: count.proposed === 0, now: count.proposed > 0 },
        { label: "On sale", n: count.onSale, done: count.onSale + count.confirmed + count.cancelled > 0 },
        { label: "Confirmed", n: count.confirmed, done: count.confirmed > 0 },
        { label: "Paid out", n: count.settled, done: count.settled > 0 },
      ]
    : [
    { label: "Offers", n: venuesItem?.request.payload.step === "venues" ? venuesItem.request.payload.offers.length : "–", done: !!venuesItem },
    { label: "Venues OK", n: venuesItem?.decision?.answer.step === "venues" ? venuesItem.decision.answer.venueIds.length : "–", done: !!venuesItem?.decision, now: !!venuesItem && !venuesItem.decision },
    { label: "Route OK", n: routeItem?.decision?.answer.approve && routeItem.request.payload.step === "route" ? routeItem.request.payload.stops.length : "–", done: !!routeItem?.decision?.answer.approve, now: !!routeItem && !routeItem.decision },
    { label: "On sale", n: count.onSale, done: views.length > 0 },
    { label: "Confirmed", n: count.confirmed, done: count.confirmed > 0 },
    { label: "Settled", n: count.settled, done: count.settled > 0 },
  ];
  if (!steps.some((s) => (s as { now?: boolean }).now)) {
    const shift = live ? 1 : 0; // the live stepper has no "Offers" step
    const idx = count.onSale > 0 ? 3 - shift : views.length && count.confirmed > count.settled ? 4 - shift : count.settled > 0 ? 5 - shift : -1;
    if (idx >= 0) (steps[idx] as { now?: boolean }).now = true;
  }

  // ---------- route ----------
  const routeViews = views.filter((v) => v.state !== "rejected");
  const mapStops: MapStop[] = routeViews.map((v) => ({
    key: v.run.show,
    label: v.run.city,
    ...where(v.run.venue, v.run.city),
    tone: v.state === "cancelled" ? "cancelled" : v.health === "at-risk" ? "warn" : "ok",
    offRoute: v.state === "cancelled",
  }));
  const itinerary: ItineraryStop[] = routeViews.map((v) => ({
    key: v.run.show,
    day: v.run.day,
    city: v.run.city,
    venueName: nameOf(v.run.venue, v.run.venueName),
    ...where(v.run.venue, v.run.city),
    off: v.state === "cancelled",
    href: `/show?address=${v.run.show}`,
    right: <HealthBadge health={v.health} />,
    // a band's own tour: each stop carries its progress, so the page needs no second list of shows
    detail: [
      `${fans(v.sold)} of ${fans(v.capacity)} fans · ${v.status}`,
      // the one date that decides a show: when ticket sales close (then when it is played)
      v.state === "onSale" ? until("sales close", v.deadline, clock) : v.state === "confirmed" ? until("show", v.date, clock) : "",
      v.run.replaces ? "smaller room, same night" : "",
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  const waitingRoute = views.length === 0 && routeItem && !routeItem.decision && routeItem.request.payload.step === "route" ? routeItem.request.payload : null;

  const cities = new Set(run.shows.map((s) => s.city));
  return (
    <div>
      <header className="band-hero">
        <div className="band-avatar" aria-hidden>
          {run.band.name
            .split(/\s+/)
            .filter((w) => /^[A-Z0-9]/.test(w)) // "Cinema of Royal Street" → CR
            .slice(0, 2)
            .map((w) => w[0].toUpperCase())
            .join("")}
        </div>
        <div className="band-hero-text">
          <span className="eyebrow">{isWalletBand ? "Your band" : live ? "Band on devnet" : demo || session.guest ? "Demo band · recorded tour" : "Recorded tour"}</span>
          <h1>{run.band.name}</h1>
          <p className="muted">
            {run.brief ? `${run.brief.wantedShows}-show tour · ${run.brief.countries.join("/")} · ${run.brief.windowDays}-day window` : `Central Europe tour · ${cities.size} cities`}
            {" · "}
            {live ? (isWalletBand ? "booked by you" : "live on devnet") : run.approvals === "dashboard" ? "you approve every step" : "in this recording the auto-pilot answered for the band; on your tour you decide"}
            {run.tour ? (
              <>
                {" · "}
                <a href={explorerUrl("address", run.tour)} target="_blank" rel="noreferrer">
                  tour on Solana ↗
                </a>
              </>
            ) : null}
            {run.partial ? " · run in progress" : ""}
          </p>
        </div>
        <div className="row band-hero-actions">
          {isWalletBand ? (
            // while this tour still sells, a new one is not the next step
            <Link href="/tour/new" className={`btn ${count.proposed + count.onSale + count.confirmed - count.settled > 0 ? "outline" : "primary"}`}>
              New tour
            </Link>
          ) : null}
          <Link href="/planner" className="btn outline">
            Plan a route
          </Link>
          <Link href={`/band?authority=${run.band.authority}`} className="btn outline">
            Track record
          </Link>
        </div>
      </header>

      {rpcError ? (
        // a recorded tour still reads well without the chain: no alarm colour for it
        <p className={`small ${live ? "warn" : "muted"}`} style={{ marginTop: 12 }}>
          {rpcError} Showing the last known state; the page retries by itself.
        </p>
      ) : null}
      <p className="small muted" style={{ marginTop: 8 }}>
        A devnet demo at small scale: each ticket on chain stands for {FANS_PER_TICKET} fans, money is devnet play money shown at full scale in the currency you pick, and a tour
        runs in about an hour instead of months (one tour day is {DEMO_DAY_SEC} seconds). Greenroom&apos;s 10% fee
        {live
          ? " is taken out of your share on every show that is played."
          : " came in after this recording; tours booked now pay it out of the band's share. This is a recorded tour: show states are read live from devnet, decisions are off here."}
      </p>
      {demo && !live ? <ReplayBar replay={replay} /> : null}


      <div className="attention" aria-label="Needs your attention">
        {attention.length === 0 ? (
          <div className="item">
            <div className="what small muted">
              <span className="dot" /> Nothing needs you right now.
            </div>
          </div>
        ) : (
          attention.map((a) => (
            <div key={`${a.tone}-${a.key}`} className="item">
              <div className="what small">
                {/* the colour and a word: never colour alone */}
                <span className={`dot ${a.tone}`} aria-hidden />
                {a.key === "story" ? null : <span className={`tone-tag ${a.tone}`}>{TONE_WORD[a.tone]}</span>}
                <span>{a.text}</span>
              </div>
              {a.cta}
            </div>
          ))
        )}
      </div>

      <div className="stepper" aria-label="Tour progress" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((s) => (
          <div key={s.label} className={`step ${s.done ? "done" : ""} ${(s as { now?: boolean }).now ? "now" : ""}`}>
            {s.label}
            <span className="n">{s.n}</span>
          </div>
        ))}
      </div>

      {views.length > 0 ? (
        <div className="stats">
          <Stat label="Fans so far" value={fans(sold)} />
          <Stat label="Ticket money held" value={money(escrow)} hint="back to fans if a show misses its ticket target" />
          <Stat label="Your share" value={money(take)} hint={count.settled === count.confirmed && count.settled ? "from played shows" : "from shows that go ahead"} />
          {/* only news: a zero here is noise */}
          {count.atRisk ? <Stat label="At risk" value={count.atRisk} tone="warn" /> : null}
          {count.cancelled ? <Stat label="Missed the target" value={count.cancelled} tone="bad" hint="every fan refunded automatically" /> : null}
        </div>
      ) : null}

      {views.length > 0 ? (
        <>
          <div className="section-title">
            <h2>Route</h2>
            <Link className="small muted" href="/planner?from=tour">
              Open in route planner →
            </Link>
          </div>
          <div className="split">
            <RouteMap stops={mapStops} venues={world.venues} />
            <div>
              <Itinerary stops={itinerary} />
              <DriveNote />
            </div>
          </div>

          {inFans ? null : (
            <>
          <h2 style={{ margin: "24px 0 10px" }}>Shows</h2>
          <div className="grid">
            {views.map((v) => (
              <ShowCard
                key={v.run.show}
                v={v}
                now={clock}
                venueName={nameOf(v.run.venue, v.run.venueName)}
                replacedByCity={v.run.replacedBy ? byShow.get(v.run.replacedBy)?.run.city : undefined}
                bandUnits={inFans}
              />
            ))}
          </div>
            </>
          )}
        </>
      ) : (
        <div className="card" style={{ marginTop: 12 }}>
          <h3>Nothing is booked yet</h3>
          <p className="small muted" style={{ marginTop: 6 }}>
            The band agent books shows only after you approve the venues and the route.{" "}
            {pending.length ? <Link href="/approvals">Go to approvals →</Link> : "Waiting for venue offers…"}
          </p>
          {waitingRoute ? (
            <div style={{ marginTop: 12 }}>
              <Itinerary
                stops={waitingRoute.stops.map((s) => ({ key: s.venueId, day: s.day, city: s.city, venueName: nameOf(s.venueId, s.venueName), lat: s.lat, lng: s.lng }))}
              />
            </div>
          ) : null}
        </div>
      )}

      {live ? null : <h2 style={{ margin: "24px 0 10px" }}>Agent feed of this recorded tour</h2>}
      {live ? (
        <Feed
          title={<h2 style={{ margin: "24px 0 10px" }}>Agent feed</h2>}
          story={run.tour ? loadStory(run.tour) : undefined}
          hideWhenEmpty
          limit={500}
          compact
          source="chain"
          shows={run.shows.map((s) => s.show)}
          cityOf={Object.fromEntries(run.shows.map((s) => [s.show, s.city]))}
          inFans={inFans}
          fallback={showsFeed(
            views.map((v) => ({ show: v.run.show, state: v.state, ticketsSold: v.sold })),
            inFans,
          )}
          empty={sold > 0 ? "The step-by-step story is still loading from devnet; each stop above shows where it stands." : "Your shows are booked; nothing else has happened yet."}
        />
      ) : (
        <Feed limit={2000} compact source="transcript" untilMs={replayR ?? undefined} />
      )}
      <p className="small" style={{ marginTop: 8 }}>
        <Link href="/feed">Open the agent feed →</Link>
      </p>
      {/* wallet details matter less than the tour: they sit below it */}
      {panel ? (
        <>
          <h2 style={{ margin: "24px 0 10px" }}>Your wallet</h2>
          {panel}
        </>
      ) : null}
    </div>
  );
}

const TONE_WORD = { wait: "Your turn", risk: "At risk", bad: "Missed", info: "Note" } as const;

function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: "warn" | "bad" }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value ${tone ?? ""}`}>{value}</div>
      {hint ? <div className="micro muted">{hint}</div> : null}
    </div>
  );
}

function PendingLine({ item }: { item: ApprovalView }) {
  const p = item.request.payload;
  if (p.step === "venues")
    return (
      <>
        <b>Approve venues:</b> {p.offers.length} offers from {new Set(p.offers.map((o) => o.city)).size} cities are waiting for your yes or no.
      </>
    );
  if (p.step === "route")
    return (
      <>
        <b>Approve the route:</b> {p.stops.map((s) => s.city).join(" → ")} ({p.summary.km.toLocaleString()} km). Nothing is booked until you say so.
      </>
    );
  return (
    <>
      <b>{p.city} was cancelled:</b> {p.options.length} replacement option{p.options.length > 1 ? "s" : ""} to choose from.
    </>
  );
}

function NoTourYet({ name, authority }: { name: string; authority: string }) {
  return (
    <div>
      <h1>{name}</h1>
      <p className="muted">Your band is set up. Time for the first tour.</p>
      <div className="cta">
        <div>
          <h2>Create your first tour</h2>
          <p className="small muted" style={{ marginTop: 6, maxWidth: 520 }}>
            Tell your agent how many people you bring, the ticket price, where to start and how long to go. It asks the venues, plans the route, and books it
            when you say yes.
          </p>
        </div>
        <Link className="btn primary big" href="/tour/new">
          Create your first tour
        </Link>
      </div>
      <p className="small muted" style={{ marginTop: 14 }}>
        Want to look around first? Find rooms on the <Link href="/venues">Venues</Link> page, sketch a run in the <Link href="/planner">Route planner</Link>, or open
        your <Link href={`/band?authority=${authority}`}>band record</Link>.
      </p>
    </div>
  );
}

function describeRpcError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  if (isRateLimit(msg)) return `${CLUSTER === "devnet" ? "The public devnet RPC" : "The RPC"} is rate-limiting this page (too many requests).`;
  if (CLUSTER === "localnet") return `Local validator unreachable (${msg.slice(0, 80)}). Is it running?`;
  // the technical reason goes to the console, the band reads a sentence
  console.warn("devnet read failed:", msg);
  return `${CLUSTER === "devnet" ? "Devnet" : "The network"} is not answering right now.`;
}
