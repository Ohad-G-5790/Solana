"use client";

import { useEffect, useState } from "react";
import { fetchLiveTour } from "@/lib/chain-live";
import { getRun, type RunSummary } from "@/lib/run";
import { useBandSession } from "./BandSession";

/**
 * The tour of the band on screen, for pages that are open to everyone (Venues,
 * Route planner): the demo band's recorded tour while the demo is open (a
 * connected wallet or not), else a connected wallet's own latest tour from
 * chain state, otherwise none. `mine` says whether it may be called "your tour".
 */
export function useBandTour(): { tour: RunSummary | null; mine: boolean } {
  const session = useBandSession();
  const [tour, setTour] = useState<RunSummary | null>(null);
  const wallet = session.wallet;
  const guest = session.guest;
  useEffect(() => {
    let alive = true;
    setTour(null);
    if (guest) void getRun().then((r) => alive && setTour(r));
    else if (wallet) void fetchLiveTour(wallet).then((t) => alive && setTour(t), () => undefined);
    return () => {
      alive = false;
    };
  }, [wallet, guest]);
  return { tour, mine: !!wallet && !guest };
}
