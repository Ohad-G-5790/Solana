"use client";

import { useMoney } from "@/components/Currency";
import { useVenueDemo } from "@/components/useVenueDemo";
import { VenueCalendar } from "@/components/VenueCalendar";
import { CLUSTER, explorerUrl } from "@/lib/config";
import { fans } from "@/lib/format";
import { totalEuro } from "@/lib/money";

/** The venue demo's nights: the next six weeks as its agent books them, and the night played on devnet. */
export default function VenueNightsPage() {
  const fmt = useMoney();
  const demo = useVenueDemo();
  if (demo === undefined) return <p className="muted">Loading the demo venue…</p>;
  if (!demo) return <p className="muted">The demo venue needs the recorded tour, which this build does not have.</p>;
  const { run, show, name } = demo;
  const venueEuro = totalEuro((show.ticketsSold * (show.ticketPriceLamports ?? 0) * (show.venueBps ?? 3000)) / 10_000, "agents");
  return (
    <div>
      <span className="eyebrow">{name}</span>
      <h1>Nights</h1>
      <p className="muted" style={{ maxWidth: 760 }}>
        The next six weeks as your agent books them: weekends for the acts that earn the most, weeknights for newer artists, your own nights kept free.
      </p>
      <h2 style={{ margin: "22px 0 10px" }}>The next six weeks</h2>
      <VenueCalendar demo={demo} weeks={6} />

      <h2 style={{ margin: "26px 0 10px" }}>Played</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Band</th>
            <th>Sold</th>
            <th>Your share</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{run.band.name}</td>
            <td>
              {fans(show.ticketsSold)} of {fans(show.capacity)} fans
            </td>
            <td>{show.state === "settled" ? fmt(venueEuro) : "after the show"}</td>
            <td>
              <a className="small" href={explorerUrl("address", show.show)} target="_blank" rel="noreferrer">
                on Solana {CLUSTER} ↗
              </a>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
