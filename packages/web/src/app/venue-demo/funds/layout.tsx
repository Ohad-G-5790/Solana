import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Funds · Venue demo",
  description: "A venue's share of every played night, paid at settlement, and a withdraw to any Solana wallet.",
  alternates: { canonical: "/venue-demo/funds/" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
