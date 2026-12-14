"use client";

import { useMemo, useSyncExternalStore } from "react";
import { countriesOf, tourById, tourKm, TOURS, type TourId } from "@/lib/sim-tours";
import { dayText, maxTickets, previewSim, usdcText } from "@/lib/tour-sim";
import { TourMap } from "./TourMap";
import styles from "./TourSimulation.module.css";

const round = (value: number, step: number) => (Math.round(value / step) * step).toLocaleString("en-GB");

/** The three tours to choose from. */
export function TourPicker({ tour, disabled, onPick }: { tour: TourId; disabled: boolean; onPick(tour: TourId): void }) {
  return <fieldset className={styles.picker} disabled={disabled}>
    <legend>Pick a tour</legend>
    {TOURS.map(({ id, title, tagline, route, days, budget, typical }) => <label key={id} className={`${styles.pick} ${id === tour ? styles.picked : ""}`}>
      <input type="radio" name="tour" value={id} checked={id === tour} onChange={() => onPick(id)} />
      <span className={styles.pickTitle}><strong>{title}</strong> {tagline}</span>
      <span>{route.length} shows in {days.at(-1)! + 1} days, {countriesOf(route)} countries</span>
      <span>Borrows {usdcText(budget.usdc, budget.usdc % 1e6 ? 1 : 0)}, takes about {typical.minutes} minutes</span>
    </label>)}
  </fieldset>;
}

const never = () => () => {};
/** The dates count from today, and the page's HTML was built on another day: they appear once the page runs. */
const useToday = () => useSyncExternalStore(never, () => true, () => false);

/** What the band is about to take on, before anything starts: the whole route and the numbers behind it. */
export function TourPreview({ tour: id }: { tour: TourId }) {
  const state = useMemo(() => previewSim(id), [id]), tour = tourById(id), today = useToday();
  const { route, days, misses: [few, most], typical } = tour, first = state.stops[0], last = state.stops.at(-1)!;
  return <>
    <div className={styles.previewMap}><TourMap state={state} focus={null} /></div>
    <div className={styles.facts}>
      <h3>What the band has to pull off</h3>
      <ul>
        <li><strong>{route.length}</strong> clubs to agree with, in {countriesOf(route)} countries</li>
        <li><strong>{round(tourKm(route), 100)} km</strong> in the van{today && `, ${dayText(first.date)} to ${dayText(last.date)}`} ({days.at(-1)! + 1} days)</li>
        <li><strong>{round(maxTickets(tour) * 0.97, 50)}</strong> tickets or so at {usdcText(tour.price, tour.price % 10_000 ? 3 : 2)}, all held in escrow</li>
        <li><strong>{few === most ? most : `${few} or ${most}`}</strong> shows that won&apos;t sell enough: refunds, and a new route</li>
        <li><strong>{round(typical.transactions, 5)}</strong> transactions or so, all real, on Solana devnet</li>
      </ul>
    </div>
  </>;
}
