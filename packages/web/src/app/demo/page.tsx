"use client";

import { useEffect } from "react";
import { useBandSession } from "@/components/BandSession";
import { Dashboard } from "@/components/Dashboard";

/** The demo band, at its own address: a real tour the agents booked on devnet, no wallet needed. */
export default function DemoPage() {
  const { guest, setGuest } = useBandSession();
  // the other band pages (Approvals, Venues, Funds…) follow the demo band from here on
  useEffect(() => {
    if (!guest) setGuest(true);
  }, [guest, setGuest]);
  return <Dashboard demo />;
}
