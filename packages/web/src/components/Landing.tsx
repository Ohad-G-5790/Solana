"use client";

import Link from "next/link";
import { Hub, Relay, Riffle, Vault } from "@lucasmarkes/hairline/react";
import type { ComponentType } from "react";
import { BASE_PATH, SIGNUP_URL } from "@/lib/config";
import { useBandSession } from "./BandSession";
import { moneyText } from "@/lib/money";
import { CurrencySwitch, useMoney } from "./Currency";
import { FaqList } from "./Faq";
import { ConnectAndGo } from "./ConnectAndGo";
import { FollowX } from "./FollowX";
import { HairlineFigure } from "./HairlineFigure";
import { route, sales } from "@/lib/hairline/figures";
import { FAQ_HOME } from "@/lib/faq";
import { LegalLinks } from "./LegalLinks";
import { RouteMap, type MapStop } from "./RouteMap";
import { SignupForm } from "./Signup";

/** Today versus with Greenroom: the pains a touring band knows, one line each side. */
const PAINS = [
  { what: "Finding venues", today: "Dozens of emails, one venue at a time, then weeks of waiting.", ours: "Your agent asks every venue along the way at once and compares the offers." },
  { what: "Planning the route", today: "Maps, spreadsheets, and an 800 km drive home after the last show.", ours: "Short drives, a day off after three shows, a last stop near home." },
  { what: "A half-empty room", today: "You find out on the night, after paying for the van and the hotel.", ours: "A show that misses its ticket target is called off early. Every fan is refunded." },
  { what: "Getting paid", today: "Chasing the door split for weeks after the show.", ours: "Band, venue and crew are paid automatically when the show settles." },
  { what: "The deal", today: "A handshake and a long email thread.", ours: "Terms both sides sign. Nothing is booked before you say yes." },
  {
    what: "Money before the show",
    today: "Fans pay months ahead, but the ticket company and the promoter hold the money and keep the interest. You see it weeks after the show.",
    ours: "The ticket money waits in your show's safe on Solana and earns interest for you until payday (coming in the full version).",
  },
];

/** The escrow's money at work, for the example on the main page: a full 8-show tour, three months ahead. */
const YIELD_EXAMPLE = { shows: 8, fans: 400, price: 30, months: 3, rate: 0.04 };

/** Each step with a Hairline figure (MIT, @lucasmarkes/hairline) that acts it out under the pointer, and plays it by itself until one arrives. */
const STEPS: { title: string; text: string; figure: ComponentType<{ play?: boolean; theme?: "dark"; label?: string }>; label: string }[] = [
  {
    title: "Answer four questions",
    text: "How many people you bring, the ticket price, where to start, how long to go.",
    figure: Riffle,
    label: "A tray of cards: the one you pick stands up",
  },
  {
    title: "Approve the route",
    text: "Venue agents make offers. You see the map, the dates and the drives, and move stops around.",
    figure: Relay,
    label: "A route lighting up stop by stop",
  },
  {
    title: "Sell or save the date",
    figure: Vault,
    label: "A vault: the ticket money stays locked until the show",
    text: "Fans pay into a safe. If a show misses its target, every fan gets their money back. In the full version the money earns interest for you while it waits.",
  },
  {
    title: "Get paid",
    figure: Hub,
    label: "A hub paying out to everyone on the show",
    text: "After the show the ticket money is split between band, venue and crew, automatically. Greenroom takes 10%, only from shows that are played.",
  },
];

/** Names the full version may work with. Listed as potential partners: none of them is confirmed. */
const PARTNERS: { name: string; logo: string }[] = [
  { name: "Solana", logo: "solana.svg" },
  { name: "Superteam Germany", logo: "superteam-germany.png" },
  { name: "Fuse Wallet", logo: "fuse-wallet.png" },
  { name: "Squads", logo: "squads.svg" },
  { name: "Pigeoning Productions", logo: "pigeoning-productions.png" },
  { name: "Nomadz", logo: "nomadz.png" },
  { name: "Jupiter", logo: "jupiter.svg" },
  { name: "Solflare", logo: "solflare.svg" },
  { name: "Phantom", logo: "phantom.svg" },
  { name: "Backpack", logo: "backpack.svg" },
  { name: "Bonk", logo: "bonk.png" },
];

/** Facts about the product, not market statistics. */
const FACTS = [
  { big: "4", text: "questions to plan a whole tour" },
  { big: "1", text: "tap to approve the route" },
  { big: "100%", text: "of the ticket money back to fans if a show misses its target" },
  { big: "0", text: "emails to venues" },
];

/** A sample tour for the picture: Berlin round trip, finishing in Leipzig. */
const SAMPLE: MapStop[] = [
  { key: "ber", label: "Berlin", lat: 52.52, lng: 13.405 },
  { key: "ham", label: "Hamburg", lat: 53.551, lng: 9.994 },
  { key: "cgn", label: "Cologne", lat: 50.938, lng: 6.96 },
  { key: "fra", label: "Frankfurt", lat: 50.11, lng: 8.682 },
  { key: "stu", label: "Stuttgart", lat: 48.776, lng: 9.183 },
  { key: "muc", label: "Munich", lat: 48.137, lng: 11.575 },
  { key: "prg", label: "Prague", lat: 50.075, lng: 14.437 },
  { key: "lej", label: "Leipzig", lat: 51.34, lng: 12.375 },
];

/** What it sounds like when the agents work: an illustration, not a recording. */
const CHAT = [
  { who: "Your agent", tone: "band", text: "8 shows in 14 days from Berlin, €30 tickets. Who has a free night?" },
  { who: "Venue · Hamburg", tone: "venue", text: "Friday works. 400 capacity, 70% of the door to the band." },
  { who: "Venue · Vienna", tone: "venue", text: "We pass: too far off this route." },
  { who: "Venue · Leipzig", tone: "venue", text: "Saturday is yours. 350 capacity." },
];

/**
 * The first page for visitors: the pitch and the sign-up for the full version.
 * Two demos (band and venue), and for bands and venues with a wallet, the way to their dashboard.
 */
export function Landing() {
  const fmt = useMoney();

  return (
    <div className="landing">
      <section className="hero">
        <div className="glow" aria-hidden />
        <span className="pill accent rise">Demo version · live on Solana devnet</span>
        <h1 className="rise d1">
          Your tour, booked by agents.
          <br />
          <span className="green">Approved by you.</span>
        </h1>
        <p className="lead rise d2">AI agents find the venues, plan the route and negotiate the deals. You approve with one tap. Tickets, refunds and payouts run by themselves.</p>
        {SIGNUP_URL ? (
          // the most important thing on the page: the visitor's email, for updates on the full version
          <div className="join-card rise d3" id="join">
            <span className="join-tag">
              <i aria-hidden>✉</i> Get updates by email
            </span>
            <h2>Be first when the full version opens.</h2>
            <p>This is a demo version. Leave your email and we will keep you posted: launch, early access and news.</p>
            <SignupForm big source="greenroom-hero" />
          </div>
        ) : (
          <p className="join-card rise d3">
            <b>This is a demo version.</b> The full version is on its way.
          </p>
        )}
        {/* two demos, each at an address people can share: the band's side and the venue's side; the page's two ways in, so the filled buttons */}
        <div className="hero-ctas rise d3">
          <Link href="/demo" className="btn primary big">
            Explore as a band →
          </Link>
          <Link href="/venue-demo" className="btn primary big">
            Explore as a venue →
          </Link>
        </div>
        <div className="hero-follow rise d3">
          <FollowX variant="button" label="Follow us on X" />
        </div>
        <ConnectCard />

        <div className="window rise d4" aria-label="A sample tour, planned by the agents">
          <div className="window-bar" aria-hidden>
            <i />
            <i />
            <i />
            <span>Your route · 8 shows · 14 days</span>
          </div>
          <div className="window-body">
            <div className="window-map">
              <RouteMap stops={SAMPLE} height={560} />
            </div>
            <div className="window-chat">
              {CHAT.map((m, i) => (
                <div key={i} className={`bubble ${m.tone}`} style={{ animationDelay: `${0.9 + i * 0.55}s` }}>
                  <span className="who">{m.who}</span>
                  {moneyText(m.text, fmt)}
                </div>
              ))}
              <div className="approve-card" style={{ animationDelay: `${0.9 + CHAT.length * 0.55}s` }}>
                <span className="who">Your agent</span>
                <b>Route ready</b>
                <span className="small muted">8 shows · 1,930 km · ends in Leipzig, 180 km from home</span>
                <span className="approve" aria-hidden>
                  Approve
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="facts">
          {FACTS.map((f) => (
            <div key={f.big}>
              <b>{f.big}</b>
              <span>{f.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="pitch" id="why">
        <span className="eyebrow">Why Greenroom</span>
        <h2>Booking a tour is a second job. It should not be.</h2>
        <p className="muted">Most bands spend months in their inbox before a single ticket is sold.</p>
        <div className="versus">
          <div className="side before">
            <h3>Without Greenroom</h3>
            <ul>
              {PAINS.map((p) => (
                <li key={p.what}>
                  <span className="mark no" aria-hidden>
                    ✕
                  </span>
                  <div>
                    <b>{p.what}</b>
                    <span>{p.today}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="side after">
            <h3>With Greenroom</h3>
            <ul>
              {PAINS.map((p) => (
                <li key={p.what}>
                  <span className="mark yes" aria-hidden>
                    ✓
                  </span>
                  <div>
                    <b>{p.what}</b>
                    <span>{p.ours}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <YieldCard />
      </section>

      <section className="pitch" id="how">
        <span className="eyebrow">How it works</span>
        <h2>From four answers to a booked tour.</h2>
        <ol className="timeline">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="step-art">
                <s.figure play theme="dark" label={s.label} />
              </span>
              <span className="step-no">Step {i + 1}</span>
              <b>{s.title}</b>
              <span className="small muted">{s.text}</span>
            </li>
          ))}
        </ol>
        {/* Greenroom's own two figures, on Hairline's engine: one line through dots */}
        <div className="figure-pair">
          <figure>
            <span className="step-art">
              <HairlineFigure figure={route} play label="A tour pinned to a map: point at a stop and the string lights from home to it" />
            </span>
            <figcaption>
              <b>One route through every stop</b>
              <span className="small muted">Point at a city: the string lights from home to it.</span>
            </figcaption>
          </figure>
          <figure>
            <span className="step-art">
              <HairlineFigure figure={sales} play label="Tickets as beads on a rod: at half the room the marker lights and the show goes ahead" />
            </span>
            <figcaption>
              <b>Half the room, and it goes ahead</b>
              <span className="small muted">Slide along the rod: once half the tickets are sold, the marker lights.</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="pitch" id="partners">
        <span className="eyebrow">Potential partners</span>
        <h2>Built in the Solana ecosystem.</h2>
        <p className="muted">The teams and communities we would like to build the full version with.</p>
        <ul className="partners">
          {PARTNERS.map((p) => (
            <li key={p.name}>
              {/* logos live in public/partners/ */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="monogram" src={`${BASE_PATH}/partners/${p.logo}`} alt="" width={34} height={34} loading="lazy" decoding="async" />
              {p.name}
            </li>
          ))}
        </ul>
        <p className="micro muted">Potential partners only: no partnership is confirmed, and names and logos belong to their owners.</p>
      </section>

      <section className="pitch faq-section" id="faq">
        <span className="eyebrow">Questions and answers</span>
        <h2>What bands and venues ask us.</h2>
        <FaqList items={FAQ_HOME} />
        <p className="faq-more">
          <Link href="/faq">All questions and answers →</Link>
        </p>
      </section>

      <section className="closing">
        <h2>Be first on the road.</h2>
        <p>The full version books real venues with real money. Leave your email for updates and early access.</p>
        <SignupForm big source="greenroom-bottom" />
        <div className="row closing-actions">
          <FollowX variant="button" />
          <Link href="/demo" className="btn outline big">
            Explore as a band →
          </Link>
        </div>
      </section>

      <footer className="landing-foot">
        <span className="brand">
          <span className="dot" /> Greenroom
        </span>
        <span className="micro muted">The demo runs on Solana devnet with play money: nothing you do here costs real money.</span>
        <CurrencySwitch />
        <Link className="micro" href="/faq">
          Questions and answers
        </Link>
        <FollowX className="micro" />
        <LegalLinks />
      </footer>
    </div>
  );
}

/** Your own band or venue: connect the wallet and the dashboard opens; connected already, it is one click away. */
function ConnectCard() {
  const { wallet, profile, venue } = useBandSession();
  return (
    <div className="connect-card rise d3" id="connect">
      <span className="connect-icon" aria-hidden>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M16 13.5h.01" />
        </svg>
      </span>
      {wallet ? (
        <>
          <p>
            <b>Your wallet is connected.</b> {profile ? `${profile.name}'s tours, approvals and money are on your dashboard.` : venue ? `${venue.name}'s nights and money are on your dashboard.` : "Set up your band or venue from your dashboard."}
          </p>
          <Link href="/dashboard" className="btn primary">
            Open your dashboard →
          </Link>
        </>
      ) : (
        <>
          <p>
            <b>A band or a venue already?</b> Connect your wallet: it is your login and your signature, and your dashboard opens with your own data.
          </p>
          <ConnectAndGo>Connect your wallet</ConnectAndGo>
          <Link className="btn outline" href="/capstone">USDC show escrow</Link>
        </>
      )}
    </div>
  );
}

/** The escrow is not idle money: a selling point no band had before, shown with a worked example in the visitor's currency. */
function YieldCard() {
  const fmt = useMoney();
  const e = YIELD_EXAMPLE;
  const held = e.shows * e.fans * e.price;
  const earned = held * e.rate * (e.months / 12);
  return (
    <div className="yield-card">
      <div>
        <span className="eyebrow">Coming in the full version</span>
        <h3>Your ticket money works while it waits.</h3>
        <p className="muted">
          Fans pay months before the show. Today that money sits with the ticket company and the promoter, and the interest is theirs; the band is paid weeks after
          the last song. On Greenroom the money waits in your show&apos;s safe on Solana, so it can earn interest for you until payday, and it still goes back to every
          fan if a show misses its target.
        </p>
      </div>
      <div className="yield-numbers" aria-label="An example">
        <div>
          <b>{fmt(held)}</b>
          <span className="micro muted">
            in the safe for a full {e.shows}-show tour: {e.fans} fans a night at {fmt(e.price)}
          </span>
        </div>
        <div>
          <b className="good">+{fmt(earned)}</b>
          <span className="micro muted">
            for the band over {e.months} months, at an example {e.rate * 100}% a year
          </span>
        </div>
      </div>
    </div>
  );
}
