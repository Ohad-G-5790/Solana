"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { onRoute, usdcText, type Choice, type City, type SimState, type SimStop } from "@/lib/tour-sim";
import { reducedMotion } from "@/lib/motion";
import { useBorders } from "./RouteMap";
import styles from "./TourSimulation.module.css";

const W = 1060, H = 640;
const VIEW = { minLat: 44.35, maxLat: 54.2, midLng: 9.1 };
const K = Math.cos((49.3 * Math.PI) / 180);
const SCALE = H / (VIEW.maxLat - VIEW.minLat);
const project = (lat: number, lng: number): [number, number] => [(lng - VIEW.midLng) * K * SCALE + W / 2, (VIEW.maxLat - lat) * SCALE];

/** The outlines end at 34° east: the land fades out before that, so the map shows no edge. */
const FADE = { from: project(50, 27.5)[0], to: project(50, 33.5)[0] };

type Side = "right" | "left" | "bottom" | "top" | "roof";
interface Label { x: number; y: number; anchor: "start" | "middle" | "end" }
/** Where a city's name looks best; the other sides are tried when something is in the way. */
const PREFERRED: Record<string, Side> = {
  Amsterdam: "left", Brussels: "left", Paris: "left", Rotterdam: "left", Lille: "left", Lyon: "left", Basel: "left", Turin: "left", Leipzig: "left", Nantes: "left", Bordeaux: "left", Bilbao: "left",
  Madrid: "left", Geneva: "left", Aarhus: "left", Oslo: "left", Groningen: "left", Florence: "left", Milan: "bottom", Vienna: "bottom", Hanover: "bottom", Munich: "top", Innsbruck: "bottom", Barcelona: "bottom", Rome: "bottom",
};
const R = 13;
/** City names: their size in the drawing, and the least they may measure on the screen, in pixels. */
const NAME = 17, SMALLEST = 11;
const SIDES: Record<Side, Label> = {
  right: { x: R + 8, y: 5, anchor: "start" }, left: { x: -R - 8, y: 5, anchor: "end" },
  bottom: { x: 0, y: R + 21, anchor: "middle" }, top: { x: 0, y: -R - 9, anchor: "middle" },
  roof: { x: -6, y: -R - 30, anchor: "start" }, // above the parked van
};
type Box = [x0: number, y0: number, x1: number, y1: number];
const overlap = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * Names each city on the side where it covers no pin and no other name. `cities` come in order of importance;
 * on a crowded map the ones without room go without a name, unless `all` need one. `letters` enlarges the names only,
 * and none lies over the `parked` van.
 */
function placeLabels(cities: City[], size: number, letters: number, frame: Box, all: boolean, parked?: City): Map<string, Label> {
  const pins = cities.map((city): { city: City; x: number; y: number; box: Box } => {
    const [x, y] = project(city.lat, city.lng), r = (R + 2) * size;
    return { city, x, y, box: [x - r, y - r, x + r, y + r] };
  });
  const [vanX, vanY] = parked ? project(parked.lat, parked.lng) : [0, 0];
  const taken: Box[] = parked ? [[vanX - 20 * size, vanY - 34 * size, vanX + 20 * size, vanY - 6 * size]] : [], placed = new Map<string, Label>();
  for (const pin of pins) {
    const { city, x, y } = pin, width = city.city.length * 9.6 * size * letters, first = PREFERRED[city.city] ?? "right";
    if (x < frame[0] || x > frame[2] || y < frame[1] || y > frame[3]) continue;
    const box = (side: Side): Box => {
      const { x: dx, y: dy, anchor } = SIDES[side], left = x + dx * size - (anchor === "end" ? width : anchor === "middle" ? width / 2 : 0);
      return [left, y + (dy - 15 * letters) * size, left + width, y + (dy + 4 * letters) * size];
    };
    const free = (side: Side) => {
      const b = box(side);
      return b[0] > frame[0] && b[2] < frame[2] && b[1] > frame[1] && b[3] < frame[3] && !taken.some((other) => overlap(b, other)) && !pins.some((other) => other !== pin && overlap(b, other.box));
    };
    const side = [first, "right" as const, "left" as const, "bottom" as const, "top" as const, ...(city === parked ? ["roof" as const] : [])].find(free) ?? (all ? first : null);
    if (!side) continue;
    taken.push(box(side));
    placed.set(city.city, SIDES[side]);
  }
  return placed;
}

/** A gentle bend, so two legs between the same cities never lie on top of each other. */
function leg(a: City, b: City): { d: string; at(t: number): [number, number] } {
  const [x0, y0] = project(a.lat, a.lng), [x1, y1] = project(b.lat, b.lng);
  const cx = (x0 + x1) / 2 - (y1 - y0) * 0.1, cy = (y0 + y1) / 2 + (x1 - x0) * 0.1;
  const mix = (p: number, c: number, q: number, t: number) => (1 - t) ** 2 * p + 2 * (1 - t) * t * c + t ** 2 * q;
  return { d: `M${x0.toFixed(1)},${y0.toFixed(1)}Q${cx.toFixed(1)},${cy.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`, at: (t) => [mix(x0, cx, x1, t), mix(y0, cy, y1, t)] };
}

function Van({ from, to, ms, size }: { from: City; to: City | null; ms: number; size: number }) {
  const [t, setT] = useState(0);
  const path = useMemo(() => (to ? leg(from, to) : null), [from.city, to?.city]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setT(0);
    if (!path) return;
    if (reducedMotion()) return setT(1);
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const share = Math.min(1, (now - start) / Math.max(1, ms));
      setT(share * share * (3 - 2 * share));
      if (share < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [path, ms]);
  const [x, y] = path ? path.at(t) : project(from.lat, from.lng);
  const left = to ? to.lng < from.lng : false;
  return <g transform={`translate(${x.toFixed(1)} ${(y - 22 * size).toFixed(1)}) scale(${(left ? -1.25 : 1.25) * size} ${1.25 * size})`} className={styles.van} aria-hidden="true">
    <path d="M-17,-9 h21 a4,4 0 0 1 3.4,1.9 l4.6,7.6 q1,1.7 1,3.4 v3.1 a2,2 0 0 1 -2,2 h-28 a2,2 0 0 1 -2,-2 v-14 a2,2 0 0 1 2,-2z" className={styles.vanBody} />
    <path d="M4.5,-5.5 h1.5 l4,6.5 h-5.5z" className={styles.vanWindow} />
    <circle cx="-10" cy="9" r="4" className={styles.vanWheel} /><circle cx="7" cy="9" r="4" className={styles.vanWheel} />
    {to && t < 1 && <path d="M-21,-4 h-7 M-21,1 h-11 M-21,6 h-6" className={styles.vanSpeed} />}
  </g>;
}

function Stop({ stop, current, size, font, text }: { stop: SimStop; current: boolean; size: number; font: number; text?: Label }) {
  const [x, y] = project(stop.lat, stop.lng);
  const r = R, round = 2 * Math.PI * r, share = Math.min(1, stop.sold / stop.capacity), goal = (stop.target / stop.capacity) * 2 * Math.PI - Math.PI / 2;
  const off = stop.state === "missed" || stop.state === "refunded";
  const won = stop.sold >= stop.target;
  return <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${size.toFixed(3)})`} className={`${styles.stop} ${styles[`stop_${stop.state}`] ?? ""} ${current ? styles.stopCurrent : ""}`}>
    {current && <circle r={r + 4} className={styles.pulse} />}
    <circle r={r} className={styles.ringBase} />
    <circle r={r} className={`${styles.ring} ${off ? styles.ringOff : won ? styles.ringWon : ""}`} transform="rotate(-90)"
      strokeDasharray={`${(share * round).toFixed(1)} ${round.toFixed(1)}`} />
    {!off && stop.state !== "paid" && <line className={styles.goal} x1={Math.cos(goal) * (r - 4)} y1={Math.sin(goal) * (r - 4)} x2={Math.cos(goal) * (r + 5)} y2={Math.sin(goal) * (r + 5)} />}
    {off ? <path d="M-5,-5 L5,5 M5,-5 L-5,5" className={styles.cross} />
      : stop.state === "paid" ? <path d="M-6,0.5 L-1.5,5 L6.5,-4.5" className={styles.tick} />
        : <circle r={4} className={won ? styles.dotWon : styles.dot} />}
    {text && <text x={text.x} y={text.y} textAnchor={text.anchor} fontSize={font} className={`${styles.city} ${off ? styles.cityOff : ""}`}>{stop.city}</text>}
    {stop.state === "paid" && stop.payout && <text y={-46} textAnchor="middle" className={styles.payout}>+{usdcText(stop.payout.band)}</text>}
  </g>;
}

function Ghosts({ choice, before, after, focus, size, font, labels }: { choice: Choice; before: SimStop; after: SimStop; focus: string | null; size: number; font: number; labels: Map<string, Label> }) {
  return <>{choice.options.map((option) => {
    const chosen = choice.chosen === option.id, hot = chosen || (!choice.chosen && focus === option.id);
    const tone = `${styles.ghostLeg} ${hot ? styles.ghostHot : ""} ${choice.chosen && !chosen ? styles.ghostGone : ""}`;
    if (!option.city) return <path key={option.id} d={leg(before, after).d} className={tone} />;
    const [x, y] = project(option.city.lat, option.city.lng), text = labels.get(option.city.city) ?? SIDES.right;
    return <g key={option.id} className={choice.chosen && !chosen ? styles.ghostGone : ""}>
      <path d={leg(before, option.city).d} className={tone} /><path d={leg(option.city, after).d} className={tone} />
      <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${size.toFixed(3)})`}>
        <circle r={10} className={`${styles.ghost} ${hot ? styles.ghostHotDot : ""}`} /><text y={5} textAnchor="middle" className={styles.ghostMark}>?</text>
        <text x={text.x} y={text.y} textAnchor={text.anchor} fontSize={font} className={styles.city}>{option.city.city}</text>
      </g>
    </g>;
  })}</>;
}

/** The tour on a map of Europe: ticket rings, the route, cancelled shows, the ways round them, and the van. */
export function TourMap({ state, focus }: { state: SimState; focus: string | null }) {
  const borders = useBorders();
  const countries = useMemo(() => borders.map(({ name, rings }) => ({
    name, d: rings.map((ring) => `${ring.map(([lng, lat], i) => { const [x, y] = project(lat, lng); return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`; }).join("")}Z`).join(""),
  })), [borders]);
  const { stops, choice, van } = state;
  const { ref, width: wide, height: tall, covered, scale } = useFrame(), top = (H - tall) / 2, fade = useId();
  const route = onRoute(stops), many = stops.length > 12;
  const reached = van.to ?? van.at, place = route.findIndex((stop) => stop.id === reached);
  const done = state.act === "tour" || state.act === "return" || state.act === "done" ? place : -1;

  // the two stops the gap lies between: replaced and cancelled stops in between do not count
  const gap = choice ? stops.findIndex((stop) => stop.id === choice.stop) : -1;
  const before = gap > 0 ? onRoute(stops.slice(0, gap)).at(-1) : undefined;
  const after = gap >= 0 ? onRoute(stops.slice(gap + 1)).find((stop) => stop.replaces !== choice!.stop) : undefined;
  const options = choice && before && after ? choice.options.flatMap(({ city }) => city ?? []) : [];

  // the camera: the gap being solved, five stops at a time while the van drives a long tour, or the whole tour.
  // Where the option cards and the summary cover the lower part of the map, the cities sit higher.
  const leg0 = Math.floor(Math.max(0, place) / 5) * 5;
  const view = (cities: City[], side: number, height: number, middle: number, most: number) => zoomTo(cities, wide - side, tall * height, top + tall * middle, most);
  const zoom = choice && before && after ? view([before, after, stops[gap], ...options], 230, covered ? 0.36 : 0.66, covered ? 0.31 : 0.5, 1.7)
    : state.act === "done" && covered ? view(stops, 230, 0.36, 0.31, 1.7)
      : many && state.act === "tour" ? view(route.slice(Math.max(0, leg0 - 1), leg0 + 6), 200, 0.66, 0.52, 1.35)
        : view(stops, 160, 0.82, 0.51, 1);

  // pins, names and the van change size less than the map does, so they stay readable at any zoom and on a phone
  const size = zoom.k ** -0.65 * Math.min(1.6, Math.max(1, (0.8 / scale) ** 0.53)) * (many ? 0.82 : 1);
  // no name is smaller than this on the screen: on a crowded map fewer of them fit instead
  const letters = Math.max(1, SMALLEST / (NAME * size * zoom.k * scale)), font = NAME * letters;
  const edge = (W - wide) / 2 + 6, frame: Box = [(edge - zoom.x) / zoom.k, (top + 6 - zoom.y) / zoom.k, (W - edge - zoom.x) / zoom.k, (H - top - 6 - zoom.y) / zoom.k];
  const rank = (stop: SimStop) => (stop.id === choice?.stop || stop.id === before?.id || stop.id === after?.id || stop.id === reached ? 0 : stop.state === "missed" || stop.replaces ? 1 : 2);
  const labels = placeLabels([...options.filter(({ city }) => !stops.some((stop) => stop.city === city)), ...[...stops].sort((a, b) => rank(a) - rank(b))], size, letters, frame, !many, state.act === "done" ? stops.find((stop) => stop.id === reached) : undefined);
  const at = stops.find((stop) => stop.id === van.at) ?? stops[0];
  const to = stops.find((stop) => stop.id === van.to) ?? null;
  return <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className={styles.map} preserveAspectRatio="xMidYMid slice" role="img"
    aria-label={route.length ? `Map of Europe with the route ${route.map(({ city }) => city).join(", ")}` : "Map of Europe"}>
    <g className={styles.camera} style={{ transform: zoom.transform }}>
      {countries.map(({ name, d }) => <path key={name} d={d} className={styles.country} />)}
      <linearGradient id={fade} gradientUnits="userSpaceOnUse" x1={FADE.from} x2={FADE.to} y1="0" y2="0"><stop offset="0" stopColor="#0c100d" stopOpacity="0" /><stop offset="1" stopColor="#0c100d" /></linearGradient>
      <rect x={FADE.from} y={-9 * H} width={9 * W} height={19 * H} fill={`url(#${fade})`} />
      {route.slice(1).map((stop, index) => {
        const from = route[index], skipped = choice && before && after && from.id === before.id && stop.id === after.id && !choice.chosen;
        if (skipped) return null;
        const driven = index + 1 < done || (index + 1 === done && stop.state === "paid");
        return <path key={`${from.id}-${stop.id}`} d={leg(from, stop).d} className={`${styles.leg} ${driven ? styles.legDriven : ""}`} />;
      })}
      {stops.map((stop) => <Stop key={stop.id} stop={stop} current={stop.id === choice?.stop || (state.act === "tour" && stop.id === van.to && stop.state !== "paid")} size={size} font={font} text={labels.get(stop.city)} />)}
      {choice && before && after && <Ghosts choice={choice} before={before} after={after} focus={focus} size={size} font={font} labels={labels} />}
      {at && state.act && <Van key={`${van.at}-${van.to}`} from={at} to={to && to.id !== at.id ? to : null} ms={van.ms} size={size} />}
    </g>
  </svg>;
}

/** How much of the drawing the box shows (the rest is cut off), at what scale, and whether cards can lie on top of it. */
function useFrame() {
  const ref = useRef<SVGSVGElement | null>(null);
  const [frame, setFrame] = useState({ width: W, height: H, scale: 0.8, covered: true });
  useEffect(() => {
    const map = ref.current;
    if (!map) return;
    const watch = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (!width || !height) return;
      const scale = Math.max(width / W, height / H);
      setFrame({ width: width / scale, height: height / scale, scale, covered: getComputedStyle(map).position === "absolute" });
    });
    watch.observe(map);
    return () => watch.disconnect();
  }, []);
  return { ref, ...frame };
}

/** Fits a set of cities into a part of the map: at most `width` by `height`, centred on `middle`. */
function zoomTo(cities: City[], width: number, height: number, middle: number, most: number): { transform: string; x: number; y: number; k: number } {
  if (!cities.length) return { transform: "translate(0px, 0px) scale(1)", x: 0, y: 0, k: 1 };
  const points = cities.map(({ lat, lng }) => project(lat, lng));
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min(most, width / Math.max(1, x1 - x0), height / Math.max(1, y1 - y0));
  const x = W / 2 - ((x0 + x1) / 2) * k, y = middle - ((y0 + y1) / 2) * k;
  return { transform: `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) scale(${k.toFixed(3)})`, x, y, k };
}
