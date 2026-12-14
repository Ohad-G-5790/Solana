import type { Metadata } from "next";
import Link from "next/link";
import { Operator } from "@/components/Operator";
import { OPERATOR, OPERATOR_COMPLETE, PRIVACY_UPDATED } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What greenroomtours.com collects (your email, if you sign up), why, where it is stored, and how to have it deleted.",
  alternates: { canonical: "/privacy/" },
  openGraph: { type: "website", siteName: "Greenroom", title: "Privacy policy · Greenroom", url: "/privacy/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

/** The privacy policy (Datenschutzerklärung): what the site collects, and the visitor's rights under the GDPR. */
export default function PrivacyPage() {
  const contact = OPERATOR_COMPLETE ? <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a> : "the contact in the Impressum";
  return (
    <article className="legal-page">
      <span className="eyebrow">Datenschutzerklärung</span>
      <h1>Privacy policy</h1>
      <p className="lead">
        Short version: if you leave your email, we store it to send you Greenroom updates, and nothing else. No cookies, no analytics, no tracking. You can have your
        address deleted at any time.
      </p>

      <h2>Who is responsible</h2>
      <p>The controller under the GDPR is:</p>
      <Operator />
      <p>
        More in the <Link href="/impressum">Impressum</Link>.
      </p>

      <h2>Email sign-up</h2>
      <p>
        When you sign up for updates we store your <b>email address</b>, <b>which form you used</b> (for example the top of the main page) and <b>the time</b>. We use it
        only to email you about Greenroom: the launch of the full version, early access and news. We do not sell it or share it with anyone for their own use.
      </p>
      <ul>
        <li>
          <b>Legal basis:</b> your consent (Art. 6(1)(a) GDPR). You can withdraw it at any time, with effect for the future, by replying to any of our emails or writing
          to {contact}.
        </li>
        <li>
          <b>Where it is stored:</b> in a Google Sheet in our Google account. Google (Google Ireland Ltd. and Google LLC) processes it on our behalf; it may be
          transferred to the USA, for which Google LLC is certified under the EU-U.S. Data Privacy Framework.
        </li>
        <li>
          <b>How long:</b> until you unsubscribe or ask us to delete it, then it is removed.
        </li>
      </ul>

      <h2>Visiting the site</h2>
      <p>
        The site is static: it has no user accounts and sets <b>no cookies</b>. It uses <b>no analytics and no tracking</b>, and its fonts and images are served from
        the site itself. To deliver the pages, our hosts process the technical data every browser sends (IP address, time, page requested, browser type) and may keep
        it in short-lived server logs for security: <b>Cloudflare</b> for greenroomtours.com and <b>GitHub Pages</b> (GitHub, Inc.) for the copy at
        ohad-g-5790.github.io. Legal basis: our legitimate interest in a working, secure site (Art. 6(1)(f) GDPR).
      </p>
      <p>
        Prices are set in euros. If you switch them to US dollars, SOL or bitcoin, your browser reads the current exchange rates from{" "}
        <b>CoinGecko</b> (api.coingecko.com), which sees your IP address like any website; in euros it never does.
      </p>
      <p>
        Your browser&apos;s storage keeps a few settings on your own device, such as whether you opened the demo, closed a notice, signed up, created a demo agent
        or picked a currency. They are never sent to us, and clearing your browser data removes them.
      </p>

      <h2>Wallets and the blockchain</h2>
      <p>
        You can use the site without a wallet. If you connect one (for example Phantom, Solflare, Backpack, OKX Wallet or Jupiter), the page reads your <b>public wallet address</b> to show your band
        or venue. To show tours, the page reads public data from the Solana devnet through a public RPC node (api.devnet.solana.com), which sees your IP address like
        any website. Anything you sign is recorded on the public Solana blockchain, where it is visible to everyone and cannot be changed or deleted, by us or anyone
        else. This demo runs on devnet with play money only.
      </p>
      <p>
        If you press <b>Charge with 20 USDC on DevNet</b>, our server sends test money to your wallet. So that everyone gets some, it remembers your <b>wallet address</b>, the
        time, the transfer&apos;s number and a scrambled form (a salted hash) of your <b>IP address</b> for one day, then deletes them. Legal basis: our legitimate interest in sharing the test money fairly
        (Art. 6(1)(f) GDPR).
      </p>

      <h2>Your rights</h2>
      <p>
        You have the right to access your data, to have it corrected or deleted, to restrict or object to its processing, to receive it in a portable format, and to
        withdraw your consent (Art. 15 to 21 GDPR). Write to {contact}. You can also complain to a data protection supervisory authority, for example the one where
        you live.
      </p>

      <p className="micro muted">Last updated {PRIVACY_UPDATED}.</p>
    </article>
  );
}
