"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useBandSession } from "@/components/BandSession";

/** A link anyone can share: /demo/ opens the demo band, no wallet needed. */
export default function DemoPage() {
  const { setGuest } = useBandSession();
  const router = useRouter();
  useEffect(() => {
    setGuest(true);
    router.replace("/");
  }, [setGuest, router]);
  return (
    <div className="not-found">
      <h1>Opening the demo band…</h1>
      <p className="muted">A real tour the agents booked on Solana devnet. No wallet needed.</p>
    </div>
  );
}
