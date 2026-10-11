import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Your agent · Venue demo",
  description: "Create a venue's booking agent: room size, genres, lowest ticket price and the venue's share of each concert.",
  alternates: { canonical: "/venue-demo/agent/" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
