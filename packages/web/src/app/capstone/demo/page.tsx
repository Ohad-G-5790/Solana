import type { Metadata } from "next";
import { CapstoneDemo } from "@/components/CapstoneDemo";

export const metadata: Metadata = {
  title: "Play the USDC escrow on devnet",
  description: "Watch a band, a venue and two fans use Greenroom's USDC ticket escrow, one real Solana devnet transaction at a time.",
};

export default function CapstoneDemoPage() {
  return <CapstoneDemo />;
}
