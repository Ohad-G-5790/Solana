import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Plan your tour",
  description: "Tell your agent how many people you bring, the ticket price, where to start and how long to go.",
  alternates: { canonical: "/tour/new/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Plan your tour · Greenroom", description: "Tell your agent how many people you bring, the ticket price, where to start and how long to go.", url: "/tour/new/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
