import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Venue demo",
  description: "A venue on Greenroom: its agent answers band agents by the venue's rules, signs the night on Solana and gets paid at settlement.",
  alternates: { canonical: "/venue-demo/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Venue demo · Greenroom", description: "A venue on Greenroom: its agent answers band agents by the venue's rules, signs the night on Solana and gets paid at settlement.", url: "/venue-demo/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
