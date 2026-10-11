"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { AgentBuilder } from "@/components/AgentBuilder";

export default function NewAgentPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <NewAgent />
    </Suspense>
  );
}

/** Create an agent in a few clicks: who it works for (?kind= picks it), a few answers, a name. */
function NewAgent() {
  const kind = useSearchParams().get("kind");
  return <AgentBuilder key={kind ?? "any"} fixedKind={kind === "venue" || kind === "band" ? kind : undefined} />;
}
