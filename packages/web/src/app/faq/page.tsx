import type { Metadata } from "next";
import Link from "next/link";
import { FaqList } from "@/components/Faq";
import { FollowX } from "@/components/FollowX";
import { SignupForm } from "@/components/Signup";
import { FAQ_GROUPS, faqJsonLd } from "@/lib/faq";

const description =
  "How Greenroom books tours for independent bands: AI booking agents, venues that fit your crowd, ticket escrow on Solana, automatic refunds and payouts, the 10% fee, and what venues get.";

export const metadata: Metadata = {
  title: "Questions and answers: tour booking, ticket escrow and payouts",
  description,
  alternates: { canonical: "/faq/" },
  openGraph: { type: "website", siteName: "Greenroom", title: "Questions and answers · Greenroom", description, url: "/faq/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

/** Questions and answers, grouped, every answer in the page (and in the FAQPage data search engines read). */
export default function FaqPage() {
  return (
    <article className="legal-page faq-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJsonLd() }} />
      <span className="eyebrow">Greenroom FAQ</span>
      <h1>Questions and answers about booking a tour</h1>
      <p className="lead">
        What bands, managers and venues ask us about AI tour booking, ticket escrow, refunds and getting paid. Still curious? <Link href="/demo">Explore the demo band</Link>{" "}
        or the <Link href="/venue-demo">venue demo</Link>.
      </p>
      {FAQ_GROUPS.map((g) => (
        <section key={g.title}>
          <h2>{g.title}</h2>
          <FaqList items={g.items} expanded />
        </section>
      ))}
      <section className="faq-signup">
        <h2>Be first on the road</h2>
        <p>The full version books real venues with real money. Leave your email for updates and early access.</p>
        <SignupForm source="greenroom-faq" />
        <p className="join-follow small">
          Or follow the build day by day: <FollowX />
        </p>
      </section>
    </article>
  );
}
