"use client";

import Link from "next/link";
import { AgentBuilder } from "@/components/AgentBuilder";
import { useVenueDemo } from "@/components/useVenueDemo";

/** The venue demo's agent: the form for the demo venue (its room, city and genres filled in), named after it. */
export default function VenueDemoAgentPage() {
  const demo = useVenueDemo();
  if (demo === undefined) return <p className="muted">Loading the demo venue…</p>;
  if (!demo) return <AgentBuilder fixedKind="venue" />;
  return (
    <AgentBuilder
      fixedKind="venue"
      owner={demo.name}
      venuePreset={demo.rules}
      agentsLink={false}
      afterCreate={() => (
        <Link href="/venue-demo" className="btn outline">
          Back to the venue dashboard
        </Link>
      )}
    />
  );
}
