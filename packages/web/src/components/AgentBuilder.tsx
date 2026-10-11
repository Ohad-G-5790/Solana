"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BandAgentTest, VenueInbox } from "./AgentTest";
import { useBandSession } from "./BandSession";
import { ChoiceOrCustom } from "./ChoiceOrCustom";
import { useMoney } from "./Currency";
import { SignupForm } from "./Signup";
import { describeAgent, GENRES, newAgentId, saveAgent, type AgentConfig, type AgentKind, type BandRules, type VenueRules } from "@/lib/agents";
import { SIGNUP_URL } from "@/lib/config";
import { moneyText } from "@/lib/money";
import { getRun, getWorld, type WorldCity } from "@/lib/run";
import { agentSuffix } from "@/lib/venue-demo";

/** The same sizes and prices as the tour wizard, which starts from this agent. */
const DRAWS = [100, 250, 500, 1000, 2000];
const PRICES = [10, 15, 20, 30, 50];
const DRIVES = [3, 5, 7];
const CAPACITIES = [150, 300, 600, 1000, 2000];
const SHARES = [25, 30, 35];

/**
 * Create an agent: who it works for, a few answers (each with a box for your
 * own number), and a name that ends with the band or venue it works for
 * ("Booker_TanteJu"). Then it answers its first requests, and the email
 * sign-up switches it on when the full version opens.
 */
export function AgentBuilder({
  fixedKind,
  owner: fixedOwner,
  venuePreset,
  afterCreate,
  agentsLink = true,
}: {
  fixedKind?: AgentKind;
  /** The band or venue the agent works for (its name ends with it); asked for when not known. */
  owner?: string;
  venuePreset?: Partial<VenueRules>;
  /** Links under a created agent (defaults to planning a tour or the venue demo). */
  afterCreate?: (agent: AgentConfig) => ReactNode;
  /** Link to Your agents (the band app's list) under a created agent. */
  agentsLink?: boolean;
}) {
  const fmt = useMoney();
  const session = useBandSession();
  const [kind, setKind] = useState<AgentKind | null>(fixedKind ?? null);
  const [cities, setCities] = useState<WorldCity[]>([]);
  const [band, setBand] = useState<BandRules>({ genre: "indie", homeCity: "Berlin", draw: 500, priceEuro: 20, maxDriveHours: 5, roundTrip: true });
  const [venue, setVenue] = useState<VenueRules>({ city: "Berlin", capacity: 600, minPriceEuro: 20, sharePct: 30, genres: ["indie", "rock"], ...venuePreset });
  const [prefix, setPrefix] = useState("");
  const [ownerText, setOwnerText] = useState("");
  const [demoBand, setDemoBand] = useState<string | null>(null);
  const [created, setCreated] = useState<AgentConfig | null>(null);

  useEffect(() => {
    void getWorld().then((w) => setCities([...w.cities].sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name))));
  }, []);
  useEffect(() => {
    if (session.guest) void getRun().then((r) => setDemoBand(r?.band.name ?? null));
  }, [session.guest]);

  // whose agent it is: given, the demo band, or the wallet's own band or venue; else the visitor types it
  const knownOwner = useMemo(() => {
    if (fixedOwner) return fixedOwner;
    if (kind === "band") return session.guest ? demoBand : session.profile?.name ?? null;
    if (kind === "venue") return session.guest ? null : session.venue?.name ?? null;
    return null;
  }, [fixedOwner, kind, session.guest, session.profile, session.venue, demoBand]);
  const owner = knownOwner ?? ownerText.trim();
  const suffix = owner ? agentSuffix(owner) : kind === "venue" ? "_YourVenue" : "_YourBand";
  const name = `${(prefix.trim() || "Booker").replace(/\s+/g, "")}${suffix}`;

  const create = () => {
    if (!kind || !owner) return;
    const a: AgentConfig = { id: newAgentId(), kind, name, createdAt: Date.now(), ...(kind === "band" ? { band } : { venue }) };
    saveAgent(a);
    setCreated(a);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (created)
    return (
      <Created
        agent={created}
        onAnother={() => (setCreated(null), setKind(fixedKind ?? null), setPrefix(""))}
        agentsLink={agentsLink}
        links={
          afterCreate?.(created) ??
          (created.kind === "band" ? (
            <Link href="/tour/new" className="btn outline">
              Plan a tour with it
            </Link>
          ) : (
            <Link href="/venue-demo" className="btn outline">
              See a venue on Greenroom
            </Link>
          ))
        }
      />
    );

  const citySelect = (value: string, onChange: (v: string) => void, label: string) => (
    <select className="select big" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {(cities.length ? cities : [{ name: value, country: "" } as WorldCity]).map((c) => (
        <option key={`${c.name}-${c.country}`} value={c.name}>
          {c.name} {c.country ? `(${c.country})` : ""}
        </option>
      ))}
    </select>
  );
  const prices = PRICES.map((p) => ({ value: p, label: fmt(p) }));

  return (
    <div className="agent-new">
      <h1>{fixedKind === "venue" && fixedOwner ? `Create the agent for ${fixedOwner}` : "Create your agent"}</h1>
      <p className="muted" style={{ marginTop: 6, maxWidth: 680 }}>
        A few clicks. Your agent negotiates for you with every other agent on Greenroom, and asks you before anything is booked.
      </p>

      {fixedKind ? null : (
        <section className="question">
          <h2>Who does it work for?</h2>
          <div className="kind-tiles" role="group" aria-label="Who the agent works for">
            <button className={`tile kind ${kind === "band" ? "on" : ""}`} onClick={() => setKind("band")} aria-pressed={kind === "band"}>
              <b>A band</b>
              <span className="small muted">Books your tours: asks the venues, plans the route, sells the tickets.</span>
            </button>
            <button className={`tile kind ${kind === "venue" ? "on" : ""}`} onClick={() => setKind("venue")} aria-pressed={kind === "venue"}>
              <b>A venue</b>
              <span className="small muted">Fills your nights: answers band agents by your rules and signs the deal.</span>
            </button>
          </div>
        </section>
      )}

      {kind === "band" ? (
        <>
          <section className="question">
            <h2>Your genre and home city</h2>
            <div className="choices">
              {GENRES.map((g) => (
                <button key={g} className={`chip ${band.genre === g ? "on" : ""}`} onClick={() => setBand({ ...band, genre: g })} aria-pressed={band.genre === g}>
                  {g}
                </button>
              ))}
            </div>
            <div style={{ marginTop: 12 }}>{citySelect(band.homeCity, (v) => setBand({ ...band, homeCity: v }), "Home city")}</div>
          </section>
          <section className="question">
            <h2>How many people do you bring?</h2>
            <ChoiceOrCustom
              label="People a night"
              options={DRAWS.map((d) => ({ value: d, label: d.toLocaleString() }))}
              value={band.draw}
              onChange={(draw) => setBand({ ...band, draw })}
              customText="Other number"
              unit="people"
              min={20}
              max={20000}
            />
          </section>
          <section className="question">
            <h2>Ticket price and longest drive</h2>
            <ChoiceOrCustom
              label="Ticket price"
              options={prices}
              value={band.priceEuro}
              onChange={(priceEuro) => setBand({ ...band, priceEuro })}
              customText={`More than ${fmt(50)}`}
              unit="€ a ticket"
              min={1}
              max={500}
            />
            <div className="choices">
              {DRIVES.map((h) => (
                <button key={h} className={`chip ${band.maxDriveHours === h ? "on" : ""}`} onClick={() => setBand({ ...band, maxDriveHours: h })} aria-pressed={band.maxDriveHours === h}>
                  up to {h} h a day
                </button>
              ))}
              <button className={`chip ${band.roundTrip ? "on" : ""}`} onClick={() => setBand({ ...band, roundTrip: !band.roundTrip })} aria-pressed={band.roundTrip}>
                finish near home
              </button>
            </div>
          </section>
        </>
      ) : kind === "venue" ? (
        <>
          <section className="question">
            <h2>Where is your venue, and how big?</h2>
            <div>{citySelect(venue.city, (v) => setVenue({ ...venue, city: v }), "Venue city")}</div>
            <ChoiceOrCustom
              label="Room capacity"
              options={CAPACITIES.map((c) => ({ value: c, label: c.toLocaleString() }))}
              value={venue.capacity}
              onChange={(capacity) => setVenue({ ...venue, capacity })}
              customText="Other size"
              unit="people"
              min={20}
              max={20000}
            />
          </section>
          <section className="question">
            <h2>What do you book?</h2>
            <div className="choices">
              {GENRES.map((g) => {
                const on = venue.genres.includes(g);
                return (
                  <button
                    key={g}
                    className={`chip ${on ? "on" : ""}`}
                    onClick={() => setVenue({ ...venue, genres: on ? venue.genres.filter((x) => x !== g) : [...venue.genres, g] })}
                    aria-pressed={on}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
          </section>
          <section className="question">
            <h2>Your terms</h2>
            <p className="small muted">The lowest ticket price you book.</p>
            <ChoiceOrCustom
              label="Lowest ticket price"
              options={prices}
              value={venue.minPriceEuro}
              onChange={(minPriceEuro) => setVenue({ ...venue, minPriceEuro })}
              customText={`More than ${fmt(50)}`}
              unit="€ a ticket"
              min={1}
              max={500}
            />
            <p className="small muted" style={{ marginTop: 12 }}>
              Your share of the ticket money for each concert.
            </p>
            <ChoiceOrCustom
              label="Your share of the concert"
              chip
              options={SHARES.map((s) => ({ value: s, label: `${s}%` }))}
              value={venue.sharePct}
              onChange={(sharePct) => setVenue({ ...venue, sharePct })}
              customText="Custom"
              unit="%"
              min={5}
              max={80}
            />
          </section>
        </>
      ) : null}

      {kind ? (
        <section className="question">
          <h2>Name your agent</h2>
          {knownOwner ? null : (
            <div style={{ marginBottom: 12 }}>
              <input
                className="input wide"
                value={ownerText}
                maxLength={40}
                placeholder={kind === "venue" ? "Your venue's name" : "Your band's name"}
                onChange={(e) => setOwnerText(e.target.value)}
                aria-label={kind === "venue" ? "Your venue's name" : "Your band's name"}
              />
            </div>
          )}
          <span className="name-field">
            <input className="input" value={prefix} maxLength={24} placeholder="Booker" onChange={(e) => setPrefix(e.target.value)} aria-label="Agent name" />
            <span className="suffix" aria-hidden>
              {suffix}
            </span>
          </span>
          <p className="small muted" style={{ marginTop: 8 }}>
            Every agent&apos;s name ends with the {kind === "venue" ? "venue" : "band"} it works for: this one will be <b>{name}</b>.
          </p>
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn primary big" onClick={create} disabled={!owner || (kind === "venue" && venue.genres.length === 0)}>
              Create agent
            </button>
            {kind === "venue" && venue.genres.length === 0 ? <span className="small warn">Pick at least one genre.</span> : null}
            {!owner ? <span className="small warn">Name your {kind === "venue" ? "venue" : "band"} first.</span> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Created({ agent, onAnother, links, agentsLink }: { agent: AgentConfig; onAnother: () => void; links: ReactNode; agentsLink: boolean }) {
  const fmt = useMoney();
  return (
    <div className="agent-new">
      <div className="agent-card hero">
        <div className="band-avatar small" aria-hidden>
          {agent.name
            .split(/[\s_]+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase() ?? "")
            .join("")}
        </div>
        <div>
          <span className="eyebrow">{agent.kind === "band" ? "Band agent" : "Venue agent"} · ready to switch on</span>
          <h1>{agent.name}</h1>
          <ul className="rules">
            {describeAgent(agent).map((r) => (
              <li key={r}>{moneyText(r, fmt)}</li>
            ))}
          </ul>
        </div>
      </div>

      <h2 style={{ margin: "28px 0 10px" }}>{agent.kind === "band" ? "How it would plan" : "How it would answer"}</h2>
      {agent.band ? <BandAgentTest rules={agent.band} /> : agent.venue ? <VenueInbox rules={agent.venue} /> : null}

      <div className="agent-live" role="region" aria-label="Get your agent live">
        <b style={{ fontSize: 18 }}>Get {agent.name} live</b>
        <p className="small muted">
          Agents go live with the full version: real venues, real money, around the clock. Leave your email and yours is among the first switched on.
        </p>
        {SIGNUP_URL ? <SignupForm big source={`greenroom-agent-${agent.kind}`} /> : <p className="small">The full version is on its way.</p>}
      </div>

      <div className="row" style={{ marginTop: 22 }}>
        {links}
        {agentsLink ? (
          <Link href="/agents" className="btn outline">
            Your agents
          </Link>
        ) : null}
        <button className="btn outline" onClick={onAnother}>
          Create another
        </button>
      </div>
      <p className="micro muted" style={{ marginTop: 14 }}>
        In this demo your agent lives in this browser. In the full version it runs on the platform around the clock.
      </p>
    </div>
  );
}
