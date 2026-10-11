import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Venues",
  description: "Find rooms for your tour: country, city, venue.",
  alternates: { canonical: "/venues/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Venues · Greenroom", description: "Find rooms for your tour: country, city, venue.", url: "/venues/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
