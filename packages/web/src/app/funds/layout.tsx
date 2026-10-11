import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Funds",
  description: "What your shows paid you, straight to your wallet at settlement, and a withdraw to any Solana wallet.",
  alternates: { canonical: "/funds/" },
  robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
