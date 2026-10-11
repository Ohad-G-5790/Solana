"use client";

import { useEffect } from "react";
import { useBandSession } from "@/components/BandSession";
import { Dashboard } from "@/components/Dashboard";

/** The connected wallet's own band: its tour, what waits on it, its money. */
export default function DashboardPage() {
  const { guest, setGuest } = useBandSession();
  // your own dashboard closes the band demo: the other band pages follow your wallet again
  useEffect(() => {
    if (guest) setGuest(false);
  }, [guest, setGuest]);
  return <Dashboard />;
}
