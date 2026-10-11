import type { Metadata } from "next";
import Link from "next/link";
import { Operator } from "@/components/Operator";
import { OPERATOR, OPERATOR_COMPLETE } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Impressum",
  description: "Legal notice for greenroomtours.com: who runs Greenroom and how to reach them.",
  alternates: { canonical: "/impressum/" },
  openGraph: { type: "website", siteName: "Greenroom", title: "Impressum · Greenroom", url: "/impressum/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

/** The legal notice (Impressum) required for a German site operator. */
export default function ImpressumPage() {
  return (
    <article className="legal-page">
      <span className="eyebrow">Legal notice</span>
      <h1>Impressum</h1>

      <h2>Angaben gemäß § 5 DDG</h2>
      <Operator />

      <h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
      {OPERATOR_COMPLETE ? <p>{OPERATOR.representative || OPERATOR.name}, address as above.</p> : <p className="muted">Being added together with the details above.</p>}

      <h2>About this site</h2>
      <p>
        Greenroom is a demo: it runs on the Solana devnet with play money, and nothing on it can be bought or paid for with real money. The partner logos on the main
        page show potential partners; they do not mean a partnership is confirmed, and the names and logos belong to their owners.
      </p>

      <h2>Privacy</h2>
      <p>
        How we handle your email and other data: <Link href="/privacy">privacy policy</Link>.
      </p>
    </article>
  );
}
