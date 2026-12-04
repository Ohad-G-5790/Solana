import type { Metadata } from "next";
import { CapstoneEscrow } from "@/components/CapstoneEscrow";

export const metadata: Metadata = {
  title: "USDC ticket escrow",
  description: "Book a show, sell tickets in USDC, and verify refunds and payouts on Solana.",
};

export default function CapstonePage() {
  return <CapstoneEscrow />;
}
