import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Your dashboard",
  description: "Your band's tour on Greenroom: shows, ticket sales, what waits on you and your money.",
  alternates: { canonical: "/dashboard/" },
  // one wallet's own page: nothing for search engines
  robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
