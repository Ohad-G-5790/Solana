/**
 * Greenroom's own Hairline figures, on the vendored kernel (kernel.js) and to
 * the ten rules of the hairline-create skill: one line threaded through dots.
 *
 *   route  a map board with a pin at each city of a tour and one string threaded
 *          through them; the pin under the pointer pulls up, its neighbours a
 *          little after it, and the string lights from home to that stop.
 *   sales  one rod with ten beads, the tickets, and a marker at half the room;
 *          the pointer's place along the rod sells beads across, and once half
 *          are across the marker takes the light: the show goes ahead.
 */
import { HL } from "./kernel.js";

const { Cam, circ, clamp, facing, fit, hull, mk, pointer, poly, prism, proj, register, rings, seg, solid, put, tset, tval, tdone, tween, disposer } = HL;

type Pt = [number, number];
export interface Stage {
  stage: HTMLElement;
  svg: SVGSVGElement;
  read: { textContent: string };
}
export interface Mounted {
  set: (value: number) => void;
  destroy: () => void;
  /** where the unseen pointer stops when the figure plays, in viewBox units; null leaves */
  tour: (Pt | null)[];
}
export interface Figure {
  name: string;
  means: string;
  range: [number, number, number];
  mount: (s: Stage, value: number) => Mounted;
}

// ---------- route: pins on a map, one string through them ----------

/** A Berlin round trip on a 150 × 120 board, east along x and south along y: the cities of the main page's sample tour. */
const STOPS: [number, number, number][] = [
  [118, 30, 17], // Berlin, home
  [64, 12, 14],
  [15, 58, 18],
  [43, 73, 15],
  [51, 97, 17],
  [89, 108, 14],
  [135, 74, 18],
  [102, 51, 16],
];
const BW = 150, BH = 120, HEAD = 5, HR = 4.4, TIE = 6;

export const route: Figure = {
  name: "route",
  means: "A tour pinned to a map: the stop under the pointer pulls up, and the string lights from home to it.",
  range: [8, 14, 20],
  mount({ stage, svg, read }, value) {
    const bag = disposer();
    let lift = value;
    const C = Cam(45, 0.5, 1.72);
    fit(C, [[0, 0, -5], [BW, 0, 0], [0, BH, -5], [BW, BH, -5], [118, 30, 17 + HEAD + 24], [64, 12, 14 + HEAD + 24], [15, 58, 18 + HEAD + 24]], 200, 166);
    const P = proj(C), front = facing(C);
    const g = mk("g", {}, svg);

    // the board: a thin plate, with the folds of the map on it
    const [bRing, bInner] = rings(0, 0, BW, BH, 8, 2);
    put(solid(g), prism(P, front, bRing, bInner, -5, 0));
    mk("path", { d: [seg(P(BW / 3, 3, 0), P(BW / 3, BH - 3, 0)), seg(P((2 * BW) / 3, 3, 0), P((2 * BW) / 3, BH - 3, 0)), seg(P(3, BH / 2, 0), P(BW - 3, BH / 2, 0))].join(""), class: "nf lo" }, g);

    // the string, one segment per leg, painted under the pins
    const legs = STOPS.slice(1).map(() => mk("path", { class: "nf" }, g));

    // the pins, far to near
    const order = STOPS.map((_, i) => i).sort((a, b) => STOPS[a][0] + STOPS[a][1] - (STOPS[b][0] + STOPS[b][1]));
    const pins = STOPS.map(() => ({ z: tween(0), needle: null as unknown as SVGPathElement, head: null as unknown as { sil: SVGPathElement; cr: SVGPathElement } }));
    for (const i of order) {
      pins[i].needle = mk("path", { class: "nf sil" }, g);
      pins[i].head = solid(g);
    }
    const ring = circ(HR, 28), inner = circ(HR - 1, 28);
    const at = (r: { u: number; v: number }[], x: number, y: number) => r.map((q) => ({ ...q, u: q.u + x, v: q.v + y }));

    let last = "";
    function draw(now: number) {
      const zs = pins.map((p) => tval(p.z, now));
      const key = zs.map((z) => z.toFixed(2)).join();
      if (key === last) return;
      last = key;
      const tie = STOPS.map(([x, y], i) => P(x, y, TIE + zs[i]));
      legs.forEach((el, k) => el.setAttribute("d", seg(tie[k], tie[k + 1])));
      STOPS.forEach(([x, y, h], i) => {
        const z = zs[i];
        pins[i].needle.setAttribute("d", seg(P(x, y, z), P(x, y, h + z)));
        put(pins[i].head, prism(P, front, at(ring, x, y), at(inner, x, y), h + z, h + HEAD + z));
      });
    }

    // hits against the resting heads (rule 01): they never move
    const rest = STOPS.map(([x, y, h]) => P(x, y, h + HEAD / 2));
    const hit = ([sx, sy]: Pt) => {
      let best = -1, bd = 30 * 30;
      rest.forEach(([x, y], i) => {
        const d = (x - sx) ** 2 + (y - sy) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      return best;
    };

    const B = register(stage, (_dt: number, now: number) => {
      draw(now);
      return pins.some((p) => !tdone(p.z, now));
    });
    bag.add(B.unregister);

    let act = -2;
    function choose(a: number) {
      if (a === act) return;
      const now = performance.now(), from = a >= 0 ? a : act;
      act = a;
      pins.forEach((p, i) => {
        const d = Math.abs(i - from);
        tset(p.z, a < 0 ? 0 : i === a ? lift : d === 1 ? lift * 0.32 : d === 2 ? lift * 0.1 : 0, now, d * 45);
        // one bright place: home at rest, the stop chosen and the string that reaches it
        p.head.sil.classList.toggle("hi", a < 0 ? i === 0 : i === a);
      });
      legs.forEach((el, k) => el.classList.toggle("hi", a > 0 && k < a));
      read.textContent = a < 0 ? "rest" : `stop ${a + 1}`;
      B.wake();
    }
    choose(-1);
    bag.add(pointer(stage, { move: (p: Pt) => choose(hit(p)), leave: () => choose(-1) }));
    bag.add(() => svg.replaceChildren());

    return { set: (v) => { lift = clamp(v, 0, 24); }, destroy: bag.dispose, tour: [rest[2], rest[5], rest[7], null] };
  },
};

// ---------- sales: beads on a rod, a marker at half ----------

const N = 10, L = 170, ZR = 22, RB = 8, TB = 7.2, REST_SOLD = 3;

export const sales: Figure = {
  name: "sales",
  means: "Tickets as beads on a rod: the pointer sells them across, and at half the room the marker lights: the show goes ahead.",
  range: [0, 40, 80],
  mount({ stage, svg, read }, value) {
    const bag = disposer();
    let stag = value;
    const C = Cam(45, 0.5, 2.0);
    fit(C, [[-14, -16, -5], [L + 14, -16, 0], [-14, 16, -5], [L + 14, 16, -5], [0, 0, ZR + RB + 8], [L, 0, ZR + RB + 8]], 200, 170);
    const P = proj(C), front = facing(C);
    const g = mk("g", {}, svg);

    // the base, the far post, and the rod
    const [base, baseIn] = rings(-14, -16, L + 14, 16, 7, 2);
    put(solid(g), prism(P, front, base, baseIn, -5, 0));
    const post = (x0: number) => { const [r, i] = rings(x0, -4, x0 + 8, 4, 3, 1); put(solid(g), prism(P, front, r, i, 0, ZR + 7)); };
    post(-10);
    mk("path", { d: seg(P(-4, 0, ZR), P(L + 4, 0, ZR)), class: "nf sil" }, g);

    // the beads and the marker at half, far to near (ascending x + y)
    const slot = (i: number, sold: boolean) => (sold ? L - 3 - TB * (N - 1 - i) - TB / 2 : 3 + TB * i + TB / 2);
    const beads = Array.from({ length: N }, (_, i) => ({ x: tween(slot(i, i >= N - REST_SOLD)), el: null as unknown as { g: SVGGElement; sil: SVGPathElement; cr: SVGPathElement } }));
    for (let i = 0; i < N; i++) beads[i].el = solid(g);
    // the marker at half the room: a thin post in front of the rod, past the beads' reach
    const MX = L / 2, [mr, mi] = rings(MX - 1.6, 10, MX + 1.6, 14, 1.4, 0.6);
    const marker = solid(g);
    put(marker, prism(P, front, mr, mi, 0, ZR + RB + 6));
    post(L + 2);
    const disc = (x: number) => {
      const end = (xx: number) => Array.from({ length: 30 }, (_, k) => {
        const t = (k / 30) * Math.PI * 2;
        return P(xx, RB * Math.cos(t), ZR + RB * Math.sin(t));
      });
      // the silhouette is the hull of both faces; the face towards the viewer (+x) is the one crease, a little inside it
      const face = Array.from({ length: 30 }, (_, k) => {
        const t = (k / 30) * Math.PI * 2;
        return P(x + TB / 2 - 0.6, (RB - 1.3) * Math.cos(t), ZR + (RB - 1.3) * Math.sin(t));
      });
      return { sil: poly(hull(end(x - TB / 2 + 0.6).concat(end(x + TB / 2 - 0.6)))), crease: poly(face) };
    };

    let last = "";
    const B = register(stage, (_dt: number, now: number) => {
      const xs = beads.map((b) => tval(b.x, now));
      const key = xs.map((x) => x.toFixed(2)).join();
      if (key !== last) {
        last = key;
        beads.forEach((b, i) => put(b.el, disc(xs[i])));
      }
      return beads.some((b) => !tdone(b.x, now));
    });
    bag.add(B.unregister);

    // the pointer's place along the rod, read off the resting rod (rule 01)
    const ra = P(0, 0, ZR)[0], rb = P(L, 0, ZR)[0];
    let sold = -1;
    function sell(s: number, from: number) {
      if (s === sold) return;
      const now = performance.now();
      sold = s;
      beads.forEach((b, i) => {
        tset(b.x, slot(i, i >= N - s), now, Math.abs(i - from) * stag);
        b.el.sil.classList.toggle("hi", s < N / 2 && i === N - s); // the lead ticket, until half are sold
      });
      marker.sil.classList.toggle("hi", s >= N / 2);
      B.wake();
    }
    sell(REST_SOLD, N - REST_SOLD);
    read.textContent = "rest";
    const move = ([sx]: Pt) => {
      const f = clamp((sx - ra) / (rb - ra), 0, 1), s = Math.round(f * N);
      sell(s, N - s);
      read.textContent = `sold ${s * 10}%`;
    };
    bag.add(pointer(stage, { move, leave: () => { sell(REST_SOLD, N - REST_SOLD); read.textContent = "rest"; } }));
    bag.add(() => svg.replaceChildren());

    const along = (f: number): Pt => [ra + (rb - ra) * f, P(L * f, 0, ZR)[1]];
    return { set: (v) => { stag = clamp(v, 0, 120); }, destroy: bag.dispose, tour: [along(0.25), along(0.62), along(0.95), null] };
  },
};
