import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Demo band",
  description: "Explore a real tour the agents booked on Solana devnet. No wallet needed.",
  alternates: { canonical: "/demo/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Demo band · Greenroom", description: "Explore a real tour the agents booked on Solana devnet. No wallet needed.", url: "/demo/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
