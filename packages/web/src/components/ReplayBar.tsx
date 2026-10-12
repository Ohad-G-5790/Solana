"use client";

import { REPLAY_SECONDS } from "@/lib/replay";
import type { Replay } from "./useReplay";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The play button of the demo band's dashboard: replays the recorded tour from the first offer to the last payout. */
export function ReplayBar({ replay }: { replay: Replay }) {
  if (!replay.available) return null;
  const { status } = replay;
  return (
    <div className={`replay-bar ${status === "idle" ? "" : "on"}`} role="group" aria-label="Replay of the recorded tour">
      <div className="replay-buttons">
        {status === "idle" ? (
          <button className="btn primary" onClick={replay.play}>
            <span aria-hidden>▶</span> Play the tour
          </button>
        ) : null}
        {status === "playing" ? (
          <button className="btn primary" onClick={replay.pause}>
            <span aria-hidden>❚❚</span> Pause
          </button>
        ) : null}
        {status === "paused" ? (
          <button className="btn primary" onClick={replay.play}>
            <span aria-hidden>▶</span> Resume
          </button>
        ) : null}
        {status === "done" ? (
          <button className="btn primary" onClick={replay.restart}>
            <span aria-hidden>↻</span> Play again
          </button>
        ) : null}
        {status === "playing" || status === "paused" ? (
          <button className="btn outline" onClick={replay.restart}>
            Restart
          </button>
        ) : null}
        {status !== "idle" ? (
          <button className="btn outline" onClick={replay.stop}>
            Back to the tour as it stands
          </button>
        ) : null}
      </div>
      {status === "idle" ? (
        <p className="small muted replay-note">
          Watch this tour run from the first offer to the last payout in about a minute. It is the real devnet run, about six minutes of it, sped up.
        </p>
      ) : (
        <div className="replay-progress">
          <div
            className="replay-track"
            role="progressbar"
            aria-label="Replay progress"
            aria-valuemin={0}
            aria-valuemax={REPLAY_SECONDS}
            aria-valuenow={Math.round(replay.seconds)}
          >
            <div className="replay-fill" style={{ width: `${replay.p * 100}%` }} />
          </div>
          <span className="small muted replay-time">
            {status === "done" ? "Replay finished" : `Replay ${clock(replay.seconds)} of ${clock(REPLAY_SECONDS)}`}
          </span>
        </div>
      )}
    </div>
  );
}
