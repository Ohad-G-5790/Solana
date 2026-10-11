"use client";

import { useEffect, useState } from "react";
import { venueSchedule, type Night, type VenueDemo } from "@/lib/venue-demo";
import { useMoney } from "./Currency";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KIND_TEXT: Record<Night["kind"], string> = { offered: "", house: "", private: "", closed: "closed", free: "free" };

/**
 * The venue's next weeks, Monday to Sunday, as its agent books them. Dates
 * come from the visitor's clock, so the calendar is drawn in the browser.
 */
export function VenueCalendar({ demo, weeks = 6 }: { demo: VenueDemo; weeks?: number }) {
  const fmt = useMoney();
  const [nights, setNights] = useState<Night[] | null>(null);
  useEffect(() => setNights(venueSchedule(demo, new Date(), weeks)), [demo, weeks]);
  if (!nights) return <p className="muted small">Reading the calendar…</p>;
  // pad the first week so the columns are Monday to Sunday
  const first = new Date(`${nights[0].date}T12:00:00`);
  const pad = (first.getDay() + 6) % 7;
  return (
    <>
      <div className="nights week-grid" role="list" aria-label="Nights">
        {DOW.slice(1)
          .concat(DOW[0])
          .map((d) => (
            <span key={d} className="micro muted dow" aria-hidden>
              {d}
            </span>
          ))}
        {Array.from({ length: pad }, (_, i) => (
          <span key={`pad-${i}`} aria-hidden />
        ))}
        {nights.map((n) => {
          const d = new Date(`${n.date}T12:00:00`);
          return (
            <div key={n.date} role="listitem" className={`night ${n.kind}`} title={n.note}>
              <span className="micro muted">
                {DOW[d.getDay()]} {d.getDate()}.{d.getMonth() + 1}.
              </span>
              {n.label ? <b className="small">{n.label}</b> : <span className="micro muted">{KIND_TEXT[n.kind]}</span>}
              {n.kind === "offered" && n.venueEuro ? <span className="micro muted">≈ {fmt(n.venueEuro)}</span> : null}
            </div>
          );
        })}
      </div>
      <p className="micro muted" style={{ marginTop: 8 }}>
        Outlined: a band your agent said yes to, waiting for its route. Weekends go to the nights that earn the most, weeknights give newer acts a stage. Dotted:
        the venue&apos;s own club nights and private hire. Mondays closed.
      </p>
    </>
  );
}
