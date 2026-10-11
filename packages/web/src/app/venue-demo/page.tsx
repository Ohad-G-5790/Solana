"use client";

import Link from "next/link";
import { VenueInbox } from "@/components/AgentTest";
import { useMoney } from "@/components/Currency";
import { plain } from "@/components/Feed";
import { useVenueDemo } from "@/components/useVenueDemo";
import { VenueCalendar } from "@/components/VenueCalendar";
import { CLUSTER, explorerUrl } from "@/lib/config";
import { fans } from "@/lib/format";
import { ticketEuro, totalEuro } from "@/lib/money";
import { COUNTRY_NAMES } from "@/lib/venue-demo";

/**
 * The venue demo's dashboard: the venue's side of Greenroom. What happened on
 * devnet comes from the recording (offer, proposal, signature, sales, payout);
 * the season's other requests are sample bands answered by the same rules.
 */
export default function VenueDemoPage() {
  const fmt = useMoney();
  const demo = useVenueDemo();

  if (demo === undefined) return <p className="muted">Loading the demo venue…</p>;
  if (!demo) return <p className="muted">The demo venue needs the recorded tour, which this build does not have.</p>;
  const { run, show, venue, name, rules, decisions, feed } = demo;
  const offers = decisions.filter((x) => x.d.offer);

  // the devnet show: what was sold and who got what
  const total = show.ticketsSold * (show.ticketPriceLamports ?? 0);
  const venueBps = show.venueBps ?? 3000;
  const payeeBps = show.payees.reduce((n, p) => n + p.bps, 0);
  const split = [
    { label: "Your venue", bps: venueBps, tone: "venue" },
    { label: run.band.name, bps: 10_000 - venueBps - payeeBps, tone: "band" },
    ...show.payees.map((p) => ({ label: p.label, bps: p.bps, tone: "crew" })),
  ];
  const story = feed.filter(
    (m) =>
      m.from === `venue:${show.venue}` ||
      (m.to === `venue:${show.venue}` && m.kind !== "tour.request") ||
      ((m.data as { show?: string } | undefined)?.show === show.show && m.kind.startsWith("crank."))
  );

  return (
    <div className="venue-demo">
      <header className="band-hero venue">
        <div className="band-avatar" aria-hidden>
          {name
            .split(/\s+/)
            .filter((w) => /^[A-Z0-9]/.test(w))
            .slice(0, 2)
            .map((w) => w[0])
            .join("")}
        </div>
        <div className="band-hero-text">
          <span className="eyebrow">
            Demo venue · {show.city}, {COUNTRY_NAMES[venue?.country ?? ""] ?? venue?.country ?? ""}
          </span>
          <h1>{name}</h1>
          <p className="muted">
            {rules.capacity.toLocaleString()} capacity · books {rules.genres.join(", ")} · asks {rules.sharePct}% of the ticket money
          </p>
        </div>
      </header>

      <div className="smart-agent">
        <b>A smart agent books your room</b>
        <p className="small muted">
          It answers every band agent the same minute, by your rules, and books the way a good programmer does: the most money for your nights, and still a stage for
          smaller artists.
        </p>
        <ul className="small">
          <li>Weekends go to the acts that fill the room and earn the most.</li>
          <li>Weeknights give newer and smaller acts a stage, without giving away a Friday.</li>
          <li>A band too small or too big for the room is told no, politely, with the reason.</li>
        </ul>
      </div>

      <div className="stats">
        <Stat label="Band agents asked" value={String(decisions.length)} hint="sample requests this season (below)" />
        <Stat label="Nights offered" value={String(offers.length)} hint="by your agent's rules" />
        <Stat label="Booked on devnet" value={`${fans(show.ticketsSold)} fans`} hint={`of ${fans(show.capacity)} for the night signed on Solana`} />
        <Stat label="Paid to you" value={show.state === "settled" ? fmt(totalEuro((total * venueBps) / 10_000, "agents")) : "after the show"} hint="automatically at settlement" />
      </div>

      <h2 style={{ margin: "26px 0 10px" }}>Your agent&apos;s inbox</h2>
      <VenueInbox rules={rules} />

      <div className="section-title">
        <h2>The next two weeks</h2>
        <Link className="small muted" href="/venue-demo/nights">
          All nights →
        </Link>
      </div>
      <VenueCalendar demo={demo} weeks={2} />

      <h2 style={{ margin: "26px 0 10px" }}>Booked on Solana {CLUSTER}</h2>
      <div className="split-2">
        <div className="card">
          <span className="eyebrow">
            Played · {show.state}
          </span>
          <h3 style={{ marginTop: 4 }}>{run.band.name}</h3>
          <p className="small muted">
            {fans(show.ticketsSold)} of {fans(show.capacity)} fans · ticket target {fans(Math.ceil((show.capacity * (show.thresholdBps ?? 5000)) / 10_000))} · tickets at{" "}
            {fmt(ticketEuro(show.ticketPriceLamports ?? 0, "agents"))}
          </p>
          <div className="split-bar" role="img" aria-label="Who got the ticket money">
            {split.map((s) => (
              <span key={s.label} className={s.tone} style={{ width: `${s.bps / 100}%` }} title={`${s.label} ${s.bps / 100}%`} />
            ))}
          </div>
          <ul className="split-list small">
            {split.map((s) => (
              <li key={s.label}>
                <i className={s.tone} aria-hidden /> {s.label} <b>{(s.bps / 100).toFixed(2).replace(/\.00$/, "")}%</b>
                {show.state === "settled" ? <span className="muted"> · {fmt(totalEuro((total * s.bps) / 10_000, "agents"))}</span> : null}
              </li>
            ))}
          </ul>
          <p className="micro muted" style={{ marginTop: 8 }}>
            Recorded before the 10% Greenroom fee; shows booked now carry it as one more payee, out of the band&apos;s share.{" "}
            <a href={explorerUrl("address", show.show)} target="_blank" rel="noreferrer">
              Show on Solana ↗
            </a>
          </p>
        </div>
        <div className="card">
          <span className="eyebrow">How it was agreed</span>
          <ol className="venue-story">
            {story.map((m) => (
              <li key={m.id}>
                <b>{m.from.startsWith("venue:") ? "Your agent" : m.from.startsWith("band:") ? `${run.band.name}'s agent` : m.from === "crank" ? "Solana" : m.from}</b>
                <span className="small">{plain(m.text, fmt)}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="cta" style={{ marginTop: 26 }}>
        <div>
          <h3>Your venue, your rules</h3>
          <p className="small muted">Set your room, genres and terms in a few clicks; your agent answers every band agent the same minute.</p>
        </div>
        <Link href="/venue-demo/agent" className="btn primary big">
          Create your venue agent
        </Link>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint ? <div className="micro muted">{hint}</div> : null}
    </div>
  );
}
