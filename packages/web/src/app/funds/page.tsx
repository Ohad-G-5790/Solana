"use client";

import { useBandSession } from "@/components/BandSession";
import { Funds } from "@/components/Funds";

/** Funds: the demo band's while the demo is open, else the connected wallet's. */
export default function FundsPage() {
  const { guest } = useBandSession();
  return <Funds key={guest ? "demo" : "wallet"} mode={guest ? "band-demo" : "wallet"} />;
}
