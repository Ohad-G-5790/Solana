"use client";

import { useEffect, useState } from "react";
import { loadVenueDemo, type VenueDemo } from "@/lib/venue-demo";

/** The venue demo's data, shared by its pages (loaded once per visit). undefined while loading, null without a recording. */
export function useVenueDemo(enabled = true): VenueDemo | null | undefined {
  const [d, setD] = useState<VenueDemo | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadVenueDemo().then((v) => alive && setD(v));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return d;
}
