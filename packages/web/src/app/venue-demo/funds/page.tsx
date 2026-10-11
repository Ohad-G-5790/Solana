"use client";

import { Funds } from "@/components/Funds";

/** The demo venue's funds: its share of the night played on devnet, and a (simulated) withdraw. */
export default function VenueDemoFundsPage() {
  return <Funds mode="venue-demo" />;
}
