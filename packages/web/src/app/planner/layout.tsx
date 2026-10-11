import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Route planner",
  description: "Sketch a tour route: drive times, distances and the way home.",
  alternates: { canonical: "/planner/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Route planner · Greenroom", description: "Sketch a tour route: drive times, distances and the way home.", url: "/planner/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
