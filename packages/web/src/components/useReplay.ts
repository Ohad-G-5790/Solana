"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { canReplay, REPLAY_SECONDS, replayTimeline } from "@/lib/replay";
import type { FeedMessage } from "@/lib/run";

export type ReplayStatus = "idle" | "playing" | "paused" | "done";

/**
 * Plays a recorded tour back: progress runs from 0 to 1 over REPLAY_SECONDS, and r is the moment of the recording
 * that is on screen (null while no replay is showing: the page then shows the tour as it stands).
 */
export function useReplay(events: FeedMessage[] | null) {
  const timeline = useMemo(() => (canReplay(events) ? replayTimeline(events ?? []) : null), [events]);
  const [status, setStatus] = useState<ReplayStatus>("idle");
  const [p, setP] = useState(0);
  // when the current stretch of playing began, and the progress it began from
  const from = useRef({ at: 0, p: 0 });

  useEffect(() => {
    if (status !== "playing") return;
    const id = setInterval(() => {
      const next = Math.min(1, from.current.p + (performance.now() - from.current.at) / (REPLAY_SECONDS * 1000));
      setP(next);
      if (next >= 1) setStatus("done");
    }, 100);
    return () => clearInterval(id);
  }, [status]);

  const start = (progress: number) => {
    from.current = { at: performance.now(), p: progress };
    setP(progress);
    setStatus("playing");
  };

  return {
    available: !!timeline,
    status,
    p,
    seconds: p * REPLAY_SECONDS,
    /** the recorded time on screen, or null when no replay is showing */
    r: timeline && status !== "idle" ? timeline.at(p) : null,
    play: () => start(status === "paused" ? p : 0),
    pause: () => setStatus("paused"),
    restart: () => start(0),
    stop: () => {
      setStatus("idle");
      setP(0);
    },
  };
}

export type Replay = ReturnType<typeof useReplay>;
