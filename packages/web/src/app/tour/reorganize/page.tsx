"use client";

import { useAnchorWallet } from "@solana/wallet-adapter-react";
import { drive, formatMinutes } from "@greenroom/world/geo";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useBandSession, useDashboardHref } from "@/components/BandSession";
import { useMoney } from "@/components/Currency";
import { DriveNote, Itinerary, type ItineraryStop } from "@/components/Itinerary";
import { Recommendation } from "@/components/Recommendation";
import { RouteMap, type MapStop } from "@/components/RouteMap";
import { KIND_LABEL } from "@/components/Approvals";
import { plain } from "@/components/Feed";
import { bookReplacements, COUNTRIES, MAX_TICKETS, MIN_TICKETS, PLATFORM_FEE, registeredVenues, type ReplacementPick } from "@/lib/book";
import { fetchLiveTour } from "@/lib/chain-live";
import { explorerUrl, FANS_PER_TICKET } from "@/lib/config";
import { dayLabel, fans } from "@/lib/format";
import { totalEuro, type Scale } from "@/lib/money";
import { liveShows, lostDates, reorganize, type DateOptions } from "@/lib/reorganize";
import { getRun, getWorld, type RunSummary, type WorldCity, type WorldVenue } from "@/lib/run";

const DROP = "drop";

/**
 * Reorganize a tour after dates were cancelled: for each lost date the agent's
 * ways to keep it (a smaller night, another room in town, a city nearby on the
 * route), the agent's pick on top, the new route as it would be, and one button
 * that books the picks. The demo band shows the same on its recorded tour,
 * without booking.
 */
export default function ReorganizePage() {
  const session = useBandSession();
  const dashboard = useDashboardHref();
  const wallet = useAnchorWallet();
  const fmt = useMoney();
  // the band's own tour; the demo band's while the demo is open, even with a wallet connected
  const own = !session.guest && !!session.wallet;
  const [run, setRun] = useState<RunSummary | null | undefined>(undefined);
  const [world, setWorld] = useState<{ cities: WorldCity[]; venues: WorldVenue[] }>({ cities: [], venues: [] });
  /** Venue id -> on-chain profile: only these venues can sign a replacement (own tours). */
  const [profiles, setProfiles] = useState<Map<string, string> | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [bookError, setBookError] = useState<string | null>(null);
  const [booked, setBooked] = useState<{ shows: string[]; signatures: string[] } | null>(null);

  useEffect(() => {
    let alive = true;
    setRun(undefined);
    const load = async () => {
      const w = await getWorld();
      if (!alive) return;
      setWorld(w);
      try {
        const r = session.guest ? await getRun() : session.wallet ? await fetchLiveTour(session.wallet) : null;
        if (!alive) return;
        setRun(r);
        // a preview needs no venue keys; booking does
        if (r && !session.guest && session.wallet) {
          const p = await registeredVenues(w);
          if (alive) {
            setProfiles(p);
            setError(null);
          }
        }
      } catch (e) {
        if (alive) {
          setError((e as Error).message.slice(0, 160));
          setRun((cur) => (cur === undefined ? null : cur));
        }
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [session.wallet, session.guest]);

  const lost = useMemo(() => (run ? lostDates(run.shows) : []), [run]);
  const dates: DateOptions[] = useMemo(() => {
    if (!run || !lost.length || !world.venues.length || (own && !profiles)) return [];
    const shows = run.shows;
    const profile = own ? session.profile : null;
    const settled = shows.filter((s) => s.state === "settled");
    return reorganize({
      shows,
      venues: world.venues,
      profiles: own ? profiles : undefined,
      band: {
        genre: profile?.genre ?? run.band.genre ?? "indie",
        draw: run.band.draw ?? Math.max(...shows.map((s) => s.capacity)) * FANS_PER_TICKET,
        showsCompleted: profile ? profile.showsCompleted : settled.length,
        ticketsSoldTotal: profile ? Number(profile.ticketsSoldTotal) : settled.reduce((n, s) => n + s.ticketsSold, 0),
        homeCity: run.band.homeCity,
      },
      priceLamports: shows.find((s) => s.ticketPriceLamports)?.ticketPriceLamports ?? 0,
      countries: run.brief?.countries ?? COUNTRIES,
      minTickets: MIN_TICKETS,
      maxTickets: MAX_TICKETS,
    });
  }, [run, lost, world.venues, own, profiles, session.profile]);

  // the agent's pick for every date (its best-ranked option, else close the gap), keeping what the band chose
  useEffect(() => {
    setPicks((cur) =>
      Object.fromEntries(dates.map((d) => [d.date.day, cur[d.date.day] === DROP || d.options.some((o) => o.id === cur[d.date.day]) ? cur[d.date.day] : (d.options[0]?.id ?? DROP)]))
    );
  }, [dates]);

  if (run === undefined) return <p className="muted">Loading the tour…</p>;
  if (!run || !run.shows.length)
    return (
      <div className="card" style={{ maxWidth: 640 }}>
        <h1>No tour to reorganize</h1>
        <p className="muted" style={{ marginTop: 8 }}>
          {error ? `The chain is busy (${error}); try again in a moment. ` : ""}When a tour has dates that were cancelled, this page finds ways to keep them.{" "}
          <Link href="/tour/new">Plan a tour</Link>
        </p>
      </div>
    );

  const scale: Scale = run.cluster === "live" && run.inApp ? "app" : "agents";
  const fee = PLATFORM_FEE?.bps ?? 0;
  const venueById = new Map(world.venues.map((v) => [v.id, v]));
  const where = (venueId: string, city: string) => {
    const v = venueById.get(venueId);
    const c = world.cities.find((x) => x.name === city);
    return { lat: v?.lat ?? c?.lat ?? 0, lng: v?.lng ?? c?.lng ?? 0 };
  };
  const live = liveShows(run.shows);
  const chosen = dates.flatMap((d) => {
    const o = d.options.find((x) => x.id === picks[d.date.day]);
    return o ? [{ d, o }] : [];
  });
  const dropped = dates.filter((d) => !d.options.some((x) => x.id === picks[d.date.day]));
  const yourShare = (o: (typeof chosen)[number]["o"]) => totalEuro(o.ticketPriceLamports * o.capacity, scale) * ((o.bandBps - fee) / 10_000);

  // the tour as it would be: the shows still on, the picks on their dates, the dropped dates off the route
  const stops: ItineraryStop[] = [
    ...live.map((s) => ({
      key: s.show,
      day: s.day,
      city: s.city,
      venueName: venueById.get(s.venue)?.name ?? s.venueName ?? s.venue,
      ...where(s.venue, s.city),
      detail: s.state === "settled" ? "played" : s.state === "proposed" ? "waiting for the venue" : "on the tour",
    })),
    ...chosen.map(({ d, o }) => ({
      key: o.id,
      day: d.date.day,
      city: o.city,
      venueName: o.venueName,
      lat: o.lat,
      lng: o.lng,
      right: <span className="badge rec">new</span>,
      detail: `replaces ${d.date.city} · ${fans(o.capacity)} fans`,
    })),
    ...dropped.map((d) => ({ key: `drop-${d.date.day}`, day: d.date.day, city: d.date.city, venueName: d.date.venueName ?? d.date.venueId, ...where(d.date.venueId, d.date.city), off: true, detail: "dropped" })),
  ].sort((a, b) => a.day - b.day);
  const mapStops: MapStop[] = stops.map((s) => ({ key: s.key, label: s.city, lat: s.lat, lng: s.lng, tone: s.off ? "cancelled" : "ok", offRoute: s.off }));

  const rec = dates.filter((d) => d.options.length).map((d) => ({ d, o: d.options[0] }));
  const canBook = own && !!wallet && !booked;
  const book = async (list: { d: DateOptions; o: (typeof chosen)[number]["o"] }[]) => {
    if (!wallet || !list.length) return;
    setBusy("Preparing the shows…");
    setBookError(null);
    try {
      const p: ReplacementPick[] = list.map(({ d, o }) => ({ option: o, day: d.date.day, replaces: d.date.show }));
      setBooked(await bookReplacements(wallet, p, setBusy));
    } catch (e) {
      setBookError((e as Error).message.slice(0, 240));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ maxWidth: 1080 }}>
      <span className="eyebrow">{own ? "Your tour" : "Demo band · recorded tour"}</span>
      <h1>Reorganize the tour</h1>
      {lost.length === 0 ? (
        <div className="card" style={{ marginTop: 14, maxWidth: 640 }}>
          <h2>Every date is still on</h2>
          <p className="muted" style={{ marginTop: 6 }}>
            No date of {run.band.name}&apos;s tour has been cancelled, so there is nothing to reorganize. When a show misses its ticket target or a venue says no, the
            date shows up here with ways to keep it. <Link href={dashboard}>Back to the tour</Link>
          </p>
        </div>
      ) : (
        <>
          <p className="muted" style={{ maxWidth: 760 }}>
            {lost.length} date{lost.length === 1 ? " was" : "s were"} cancelled on {run.band.name}&apos;s tour; every fan who bought was refunded automatically. For each
            one the agent asked the venues again with the same rules: a smaller room the same night, another room in town, or a city near the route. Pick one per date
            or drop it and close the gap. Nothing is booked until you press the button, and the venue still signs each night.
          </p>
          {!own ? (
            <p className="small demo-note" style={{ marginTop: 10 }}>
              This is the demo band&apos;s recorded tour: you can try the choices, but only a band can book its own replacements.{" "}
              {session.wallet ? (
                <>
                  Your own tour is one click away:{" "}
                  <button className="link-btn" onClick={() => session.setGuest(false)}>
                    leave the demo
                  </button>
                  .
                </>
              ) : (
                <>
                  <Link href="/tour/new">Plan your own tour</Link> to see it on yours.
                </>
              )}
            </p>
          ) : null}

          {dates.length === 0 ? (
            <p className="muted small" style={{ marginTop: 14 }}>
              {own && !profiles ? (error ? `Could not ask the venues (${error}); reload the page to try again.` : "Asking the venues on devnet…") : "Finding options…"}
            </p>
          ) : (
            <>
              <Recommendation
                title={rec.length ? `Keep ${rec.length} of ${dates.length} date${dates.length === 1 ? "" : "s"}` : "Close the gaps"}
                lead={
                  rec.length
                    ? "The agent's pick for each date: the option that keeps the most of the night for the least extra driving."
                    : "No venue nearby can take these nights; dropping them keeps the rest of the tour as it is."
                }
                items={rec.map(({ d, o }) => ({
                  key: o.id,
                  label: `${dayLabel(d.date.day)}: ${o.venueName}, ${o.city}`,
                  why: `${KIND_LABEL[o.kind].toLowerCase()} · ${fans(o.capacity)} fans, goes ahead at ${fans(o.required)} · ${o.detourKm > 0 ? `+${o.detourKm} km` : "no extra driving"} · ≈ ${fmt(yourShare(o))} to you at a full house`,
                }))}
                action={
                  rec.length && canBook ? (
                    <button className="btn primary small" disabled={!!busy} onClick={() => book(rec)}>
                      Book the recommended
                    </button>
                  ) : null
                }
              />

              {dates.map((d) => {
                const pick = picks[d.date.day] ?? DROP;
                const name = d.date.venueName ?? venueById.get(d.date.venueId)?.name ?? d.date.venueId;
                const original = where(d.date.venueId, d.date.city);
                return (
                  <section key={d.date.day} className="card reorg-date" aria-label={`${dayLabel(d.date.day)}, ${d.date.city}`}>
                    <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                      <h2>
                        {dayLabel(d.date.day)}: {d.date.city}
                      </h2>
                      <span className={`badge ${d.date.declined ? "rejected" : "cancelled"}`}>{d.date.declined ? "venue said no" : "cancelled"}</span>
                    </div>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      {d.date.declined
                        ? `${name} declined the night.`
                        : `${name} sold ${fans(d.date.ticketsSold)} of the ${fans(Math.ceil((d.date.capacity * d.date.thresholdBps) / 10_000))} fans it needed${d.date.attempts > 1 ? ", and the smaller room tried after it missed too" : ""}; every fan was refunded.`}
                    </p>
                    <div className="options" role="radiogroup" aria-label={`Ways to keep ${dayLabel(d.date.day)}`}>
                      {d.options.map((o, i) => {
                        const fromOld = drive(original, o);
                        return (
                          <label key={o.id} className={`option ${pick === o.id ? "chosen" : ""}`}>
                            <span className="micro muted" style={{ textTransform: "uppercase", letterSpacing: 1.4, fontWeight: 700 }}>
                              <input type="radio" name={`day-${d.date.day}`} checked={pick === o.id} onChange={() => setPicks((p) => ({ ...p, [d.date.day]: o.id }))} /> {KIND_LABEL[o.kind]}{" "}
                              {i === 0 ? <span className="badge rec">recommended</span> : null}
                            </span>
                            <b>
                              {o.venueName}, {o.city}
                            </b>
                            <span className="small">
                              {fans(o.capacity)} fans · goes ahead at <b>{fans(o.required)}</b> · ≈ {fmt(yourShare(o))} to you at a full house
                            </span>
                            <span className="small muted">
                              Venue {o.venueBps / 100}% · {o.detourKm > 0 ? `+${o.detourKm} km to the tour` : "no extra driving"}
                              {o.kind === "nearby-city" ? ` · ${fromOld.km} km from ${d.date.city}` : ""}
                              {o.driveInKm > 0 ? ` · ${formatMinutes(o.driveInMinutes)} in from the previous show` : ""}
                            </span>
                            <span className="micro muted">{plain(o.reason, fmt)}</span>
                          </label>
                        );
                      })}
                      <label className={`option ${pick === DROP ? "chosen" : ""}`}>
                        <span className="micro muted" style={{ textTransform: "uppercase", letterSpacing: 1.4, fontWeight: 700 }}>
                          <input type="radio" name={`day-${d.date.day}`} checked={pick === DROP} onChange={() => setPicks((p) => ({ ...p, [d.date.day]: DROP }))} /> Close the gap{" "}
                          {d.options.length === 0 ? <span className="badge rec">recommended</span> : null}
                        </span>
                        <b>Drop this date</b>
                        <span className="small muted">
                          {d.options.length ? "The tour goes on without it: a day off or a longer drive between the shows around it." : "No venue nearby can take the night; the tour goes on without it."}
                        </span>
                      </label>
                    </div>
                  </section>
                );
              })}

              <div className="section-title">
                <h2>The tour after this</h2>
                <span className="small muted">
                  {chosen.length} new show{chosen.length === 1 ? "" : "s"}
                  {dropped.length ? ` · ${dropped.length} date${dropped.length === 1 ? "" : "s"} dropped` : ""}
                </span>
              </div>
              <div className="split">
                <RouteMap stops={mapStops} venues={world.venues} />
                <div>
                  <Itinerary stops={stops} />
                  <DriveNote />
                </div>
              </div>

              <div className="card reorg-book" style={{ marginTop: 16 }}>
                {booked ? (
                  <>
                    <b className="good">
                      {booked.shows.length} replacement show{booked.shows.length === 1 ? "" : "s"} proposed.
                    </b>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      Each venue&apos;s agent signs within about 10 minutes, then tickets go on sale. The dashboard shows them on the dates they replace.{" "}
                      {booked.signatures.map((s, i) => (
                        <a key={s} href={explorerUrl("tx", s)} target="_blank" rel="noreferrer">
                          transaction {i + 1} ↗{" "}
                        </a>
                      ))}
                    </p>
                    <Link className="btn primary small" href={dashboard} style={{ marginTop: 10 }}>
                      Back to the tour
                    </Link>
                  </>
                ) : (
                  <>
                    <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                      <button className="btn primary" disabled={!canBook || !chosen.length || !!busy} onClick={() => book(chosen)}>
                        {chosen.length ? `Book ${chosen.length} replacement show${chosen.length === 1 ? "" : "s"}` : "Nothing to book"}
                      </button>
                      <Link className="btn outline" href={dashboard}>
                        Back to the tour
                      </Link>
                    </div>
                    <p className="small muted" style={{ marginTop: 8 }}>
                      {own
                        ? `One approval in your wallet: each show is proposed to its venue with the ${fee / 100}% Greenroom fee, fans buy for about 10 minutes, and it goes ahead once it reaches its target. Dropped dates need nothing.`
                        : "Booking replacements needs your own band and tour; the demo band's tour is a recording."}
                    </p>
                    {busy ? <p className="small">{busy}</p> : null}
                    {bookError ? <p className="small bad">{bookError}</p> : null}
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
