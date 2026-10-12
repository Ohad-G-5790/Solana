/**
 * Hairline graphics for the main page: one-pixel line drawings in the site's
 * off-white with one green line, drawn in once when the page opens. Decorative
 * only (aria-hidden); every line keeps one pixel at any size (non-scaling stroke).
 */

const line = { vectorEffect: "non-scaling-stroke" as const };

/** A tour route that draws itself in: pathLength 1 lets one CSS animation fit every path. */
function Draw({ d, accent = false, delay = 0 }: { d: string; accent?: boolean; delay?: number }) {
  return <path d={d} pathLength={1} className={`draw${accent ? " accent" : ""}`} style={{ ...line, animationDelay: `${delay}s` }} />;
}

/**
 * Behind the hero, drawn in page coordinates of a 1440 px wide screen (the
 * header is the top 64 px): a stage floor low in the margins, faint sound rings
 * behind the headline, and a tour that loops around the content through the
 * empty side margins and over the top, never across the words.
 */
export function HairlineStage() {
  const vx = 720; // vanishing point of the floor
  const floor = [640, 662, 692, 732, 786, 856, 946];
  const rays = Array.from({ length: 25 }, (_, i) => -720 + i * 120);
  const left = [
    [140, 900],
    [222, 662],
    [160, 430],
    [250, 160],
  ];
  const right = [
    [1190, 160],
    [1282, 430],
    [1220, 662],
    [1300, 900],
  ];
  const path = (pts: number[][]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
  return (
    <svg className="hairline hairline-stage" viewBox="0 0 1440 1000" preserveAspectRatio="xMidYMin meet" aria-hidden>
      {/* the floor shows in the side margins only: the cards in the middle are see-through */}
      <defs>
        <linearGradient id="hairline-sides">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.2" stopColor="#fff" />
          <stop offset="0.3" stopColor="#000" />
          <stop offset="0.7" stopColor="#000" />
          <stop offset="0.8" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id="hairline-floor">
          <rect width="1440" height="1000" fill="url(#hairline-sides)" />
        </mask>
      </defs>
      <g className="faint floor" mask="url(#hairline-floor)">
        {floor.map((y) => (
          <path key={y} d={`M0 ${y} H1440`} style={line} />
        ))}
        {rays.map((x) => (
          <path key={x} d={`M${vx} 600 L${x} 1000`} style={line} />
        ))}
      </g>
      <g className="rings">
        {[150, 240, 340, 450].map((r) => (
          <circle key={r} cx={vx} cy={300} r={r} style={line} />
        ))}
      </g>
      {/* the tour: up the left margin, over the top, down the right */}
      <g className="tour">
        <Draw d={path(left)} accent delay={0.6} />
        <Draw d="M250 160 Q720 30 1190 160" accent delay={1.4} />
        <Draw d={path(right)} accent delay={2.2} />
        {[...left, ...right].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={3.5} className="stop" style={{ ...line, animationDelay: `${0.7 + i * 0.25}s` }} />
        ))}
      </g>
    </svg>
  );
}

/** "How it works": one drawing per step, in the same hand as the stage. */
export function HairlineStep({ step }: { step: 0 | 1 | 2 | 3 }) {
  return (
    <svg className="hairline hairline-step" viewBox="0 0 220 120" aria-hidden>
      {step === 0 ? <Questions /> : step === 1 ? <Route /> : step === 2 ? <Ticket /> : <Split />}
    </svg>
  );
}

/** Four questions: four rows, one answered. */
function Questions() {
  return (
    <>
      {[24, 48, 72, 96].map((y, i) => (
        <g key={y}>
          <circle cx={24} cy={y} r={5} style={line} className={i === 1 ? "accent-fill" : undefined} />
          <path d={`M38 ${y} H${i % 2 ? 96 : 112}`} style={line} />
          <rect x={128} y={y - 8} width={70} height={16} rx={8} style={line} className={i === 1 ? "accent" : undefined} />
        </g>
      ))}
      <Draw d="M150 48 l5 5 l10 -10" accent delay={0.8} />
    </>
  );
}

/** The route: stops on a dotted map, the drive between them, home at the end. */
function Route() {
  const stops = [
    [28, 88],
    [72, 40],
    [118, 72],
    [160, 30],
    [196, 84],
  ];
  return (
    <>
      <g className="dots">
        {Array.from({ length: 6 }, (_, r) => Array.from({ length: 11 }, (_, c) => <circle key={`${r}-${c}`} cx={10 + c * 20} cy={10 + r * 20} r={0.8} />))}
      </g>
      <Draw d={stops.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ")} accent delay={0.4} />
      {stops.map(([x, y], i) => (i === stops.length - 1 ? <rect key={i} x={x - 4} y={y - 4} width={8} height={8} style={line} className="stop" /> : <circle key={i} cx={x} cy={y} r={4} style={line} className="stop" />))}
    </>
  );
}

/** Sell or save the date: a ticket, its sales so far, and the line it has to cross. */
function Ticket() {
  return (
    <>
      <path d="M20 22 H200 V48 a12 12 0 0 0 0 24 V98 H20 V72 a12 12 0 0 0 0 -24 Z" style={line} />
      <path d="M150 26 V94" className="perforation" style={line} />
      <path d="M40 60 H130" style={line} />
      <Draw d="M40 60 H100" accent delay={0.6} />
      <path d="M85 50 V70" style={line} className="accent" />
      <text x={85} y={44} textAnchor="middle" className="label">
        50%
      </text>
      <circle cx={175} cy={60} r={9} style={line} />
    </>
  );
}

/** Get paid: one payment, split three ways at the show. */
function Split() {
  const ends = [
    [196, 24, "band"],
    [196, 60, "venue"],
    [196, 96, "crew"],
  ] as const;
  return (
    <>
      <path d="M20 60 H86" style={line} />
      <circle cx={20} cy={60} r={4} style={line} />
      {ends.map(([x, y, label], i) =>
        i === 0 ? (
          <Draw key={label} d={`M86 60 C120 60 128 ${y} 160 ${y} H${x - 6}`} accent delay={0.6} />
        ) : (
          <path key={label} d={`M86 60 C120 60 128 ${y} 160 ${y} H${x - 6}`} style={line} />
        ),
      )}
      {ends.map(([x, y, label], i) => (
        <g key={label}>
          <circle cx={x} cy={y} r={5} style={line} className={i === 0 ? "accent" : undefined} />
          <text x={x - 14} y={y - 8} textAnchor="end" className="label">
            {label}
          </text>
        </g>
      ))}
    </>
  );
}
