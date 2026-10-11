"use client";

import { TOUR_COUNTRIES } from "@/lib/countries";
import { toVenueOffer, venueOfferHeuristic } from "@greenroom/agents/offers";
import { planTour } from "@greenroom/agents/planner";
import type { City } from "@greenroom/world";
import { drive, formatMinutes } from "@greenroom/world/geo";
import { useEffect, useMemo, useState } from "react";
import { recommendRequests, SAMPLE_REQUESTS, venueDecides, type BandRequest, type BandRules, type VenueRules } from "@/lib/agents";
import { LAMPORTS_PER_EURO } from "@/lib/config";
import { getWorld, type WorldCity, type WorldVenue } from "@/lib/run";
import { Recommendation } from "./Recommendation";
import { RouteMap, type MapStop } from "./RouteMap";
import { useMoney } from "./Currency";
import { moneyText } from "@/lib/money";

const COUNTRIES = TOUR_COUNTRIES;

/**
 * A band agent's first try, in this browser: every venue answers its request
 * with the venue agents' rules, and the planner draws the route. Nothing is
 * sent anywhere and nothing is booked.
 */
export function BandAgentTest({ rules }: { rules: BandRules }) {
  const [world, setWorld] = useState<{ cities: WorldCity[]; venues: WorldVenue[] } | null>(null);
  useEffect(() => {
    void getWorld().then(setWorld);
  }, []);
  const result = useMemo(() => {
    if (!world) return null;
    const req = { genre: rules.genre, draw: rules.draw, targetPriceLamports: rules.priceEuro * LAMPORTS_PER_EURO, trackRecord: { showsCompleted: 0, ticketsSoldTotal: 0 } };
    const venues = world.venues.filter((v) => COUNTRIES.includes(v.country));
    const decisions = venues.map((v) => ({ v, d: venueOfferHeuristic(v as never, req) }));
    const offers = decisions.filter((x) => x.d.offer).map((x) => toVenueOffer(x.v as never, x.v.id, x.d, 14));
    const byId = new Map(venues.map((v) => [v.id, v]));
    const limit = rules.maxDriveHours * 60;
    // the agent keeps its own rule: a city that needs a longer drive than the limit is left out and the route planned again
    const left: string[] = [];
    let stops: WorldVenue[] = [];
    let longest = 0;
    for (let round = 0; round < 6; round++) {
      const plan = planTour({
        band: { genre: rules.genre as never, draw: rules.draw, targetPriceLamports: req.targetPriceLamports, homeCity: rules.homeCity },
        offers: offers.filter((o) => !left.includes(o.city)),
        cities: world.cities as City[],
        wantedShows: 8,
        windowDays: 14,
        startCity: rules.homeCity,
        roundTrip: rules.roundTrip,
      });
      stops = plan.map((p) => byId.get(p.venueId)!).filter(Boolean);
      const legs = stops.slice(1).map((s, i) => drive(stops[i], s).minutes);
      longest = legs.reduce((m, x) => Math.max(m, x), 0);
      const far = legs.findIndex((x) => x > limit);
      if (far === -1) break;
      // drop the far end of the leg (never the first city, where the tour starts)
      left.push(stops[far + 1].city);
    }
    return { offers: offers.length, declined: decisions.length - offers.length, stops, longest, left };
  }, [world, rules]);

  if (!result) return <p className="muted small">Your agent is asking the venues…</p>;
  if (!result.stops.length)
    return <p className="small warn">No venue took the request: {rules.draw.toLocaleString()} people may be too few or too many for the rooms here. Try another size.</p>;
  const tooLong = result.longest > rules.maxDriveHours * 60;
  const map: MapStop[] = result.stops.map((s) => ({ key: s.id, label: s.city, lat: s.lat, lng: s.lng }));
  return (
    <div className="agent-test">
      <p className="small">
        <b>{result.offers} venues said yes</b>, {result.declined} said no. Your agent picked {result.stops.length} of them:
      </p>
      <p className="route-line">{result.stops.map((s) => s.city).join(" → ")}</p>
      <p className={`small ${tooLong ? "warn" : "muted"}`}>
        Longest drive {formatMinutes(result.longest)}
        {tooLong ? `: over your ${rules.maxDriveHours} h limit, so your agent would ask you before booking it.` : `, inside your ${rules.maxDriveHours} h limit.`}
        {result.left.length ? ` It left out ${result.left.join(", ")} to keep every drive under ${rules.maxDriveHours} h.` : ""}
      </p>
      <RouteMap stops={map} height={360} />
    </div>
  );
}

/** A venue agent's inbox: each band agent's request and the venue agent's answer, with its reason. */
export function VenueInbox({ rules, requests = SAMPLE_REQUESTS, limit }: { rules: VenueRules; requests?: BandRequest[]; limit?: number }) {
  const fmt = useMoney();
  const rows = requests.map((r) => ({ r, d: venueDecides(rules, r) }));
  const offers = rows.filter((x) => x.d.offer);
  // compact: the first answers, the rest on demand
  const [all, setAll] = useState(false);
  const first = limit ?? 6;
  const shown = all ? rows : rows.slice(0, first);
  // the agent's pick, on top: who to say yes to first (a demo: approving marks them, nothing is sent)
  const picks = recommendRequests(rules, rows);
  const picked = new Set(picks.map((x) => x.r.band));
  const [approved, setApproved] = useState<Set<string>>(new Set());
  return (
    <div className="inbox">
      <p className="small muted">
        {rows.length} band agents asked; your agent offered a night to <b className="good">{offers.length}</b> and declined {rows.length - offers.length}. Sample requests from
        fictional bands.
      </p>
      <Recommendation
        title={approved.size ? `You signed ${approved.size} night${approved.size === 1 ? "" : "s"}` : `Sign these ${picks.length} first`}
        lead={`Your agent offered ${offers.length} nights by your rules; these fill your room, pay you the most and come with a record. Signing puts their tickets on sale (in the demo, nothing is sent).`}
        items={picks.map(({ r, d, fillPct }) => ({
          key: r.band,
          label: (
            <>
              {r.band} {approved.has(r.band) ? <span className="badge rec">signed</span> : null}
            </>
          ),
          why: `fills ${fillPct}% of your room · ≈ ${fmt(d.venueEuro)} for you at a full house · ${r.showsPlayed ? `${r.showsPlayed} shows played` : "a new band"}${rules.genres.includes(r.genre) ? ` · ${r.genre}, on your programme` : ""}`,
        }))}
        more={offers.length > picks.length ? offers.length - picks.length : undefined}
        action={
          approved.size ? null : (
            <button className="btn primary small" onClick={() => setApproved(new Set(picked))}>
              Sign these {picks.length}
            </button>
          )
        }
      />
      <ul>
        {shown.map(({ r, d }) => (
          <li key={r.band} className={d.offer ? "yes" : "no"}>
            <span className={`mark ${d.offer ? "yes" : "no"}`} aria-hidden>
              {d.offer ? "✓" : "✕"}
            </span>
            <div>
              <b>
                {r.band} {picked.has(r.band) ? <span className="badge rec">{approved.has(r.band) ? "signed" : "recommended"}</span> : null}
              </b>
              <span className="small muted">
                {r.genre} · {r.draw.toLocaleString()} people · {fmt(r.priceEuro)} · {r.showsPlayed ? `${r.showsPlayed} shows played` : "no record yet"} · from {r.homeCity}
              </span>
              <span className="small">{moneyText(d.reasoning, fmt)}</span>
            </div>
            {d.offer ? (
              <span className="inbox-money" title="Your share of the ticket money if the night sells out">
                ≈ {fmt(d.venueEuro)}
                <span className="micro muted"> for you at a full house</span>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length > shown.length ? (
        <button className="btn outline small" style={{ marginTop: 10 }} onClick={() => setAll(true)}>
          Show all {rows.length} answers
        </button>
      ) : null}
    </div>
  );
}
