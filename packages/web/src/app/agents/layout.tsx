import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Your agents",
  description: "The agents you created on Greenroom.",
  alternates: { canonical: "/agents/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Your agents · Greenroom", description: "The agents you created on Greenroom.", url: "/agents/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
