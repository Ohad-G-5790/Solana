"use client";

import { useEffect, useRef } from "react";
import { HL } from "@/lib/hairline/kernel.js";
import type { Figure } from "@/lib/hairline/figures";

/**
 * One of Greenroom's own Hairline figures (lib/hairline/figures.ts), mounted the
 * way the package mounts its own: the kernel's styles, a 400 × 320 svg in a 5:4
 * box, the shared frame loop, and with `play` an unseen pointer that walks the
 * figure's tour until a real one arrives. The read-out goes to `onRead`.
 */
export function HairlineFigure({ figure, play = false, label, onRead }: { figure: Figure; play?: boolean; label?: string; onRead?: (text: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stage = ref.current;
    if (!stage) return;
    HL.inject(document);
    const svg = HL.mk("svg", { viewBox: "0 0 400 320", "aria-hidden": "true" }, stage);
    const read = {
      set textContent(text: string) {
        onRead?.(text);
      },
      get textContent() {
        return "";
      },
    };
    const fig = figure.mount({ stage, svg, read }, figure.range[1]);
    const lap = play ? HL.tour(stage, fig.tour, () => undefined) : null;
    return () => {
      lap?.stop();
      fig.destroy();
      svg.remove();
    };
  }, [figure, play, onRead]);
  return <div ref={ref} data-hairline={figure.name} data-hairline-theme="dark" role="img" aria-label={label ?? figure.means} />;
}
