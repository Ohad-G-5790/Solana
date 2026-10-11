import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Nights · Venue demo",
  description: "A venue's next weeks as its Greenroom agent books them: weekends for the acts that earn the most, weeknights for newer artists.",
  alternates: { canonical: "/venue-demo/nights/" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
