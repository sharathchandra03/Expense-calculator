import type { CSSProperties } from "react";

/* Seeded random so server and client render identical dots (no hydration mismatch).
   Dots are scattered over a 360 x 400 tile that loops vertically. */
function starShadows(n: number, seed: number, rgb: string, alpha: number) {
  let t = seed;
  const rnd = () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from(
    { length: n },
    () => `${Math.floor(rnd() * 360)}px ${Math.floor(rnd() * 400)}px rgba(${rgb},${alpha})`
  ).join(",");
}

// Faint white dots: a quiet background that never competes with the text.
const STARS_SMALL = starShadows(22, 11, "255,255,255", 0.28);
const STARS_MEDIUM = starShadows(10, 23, "255,255,255", 0.2);
const STARS_BIG = starShadows(5, 37, "255,255,255", 0.14);

const layer = (stars: string, dur: string): CSSProperties =>
  ({ ["--stars"]: stars, ["--star-dur"]: dur }) as CSSProperties;

/* Put as the FIRST child of a `relative isolate` container. zIndex -1 + isolate keeps the dots
   above the card background but behind every piece of text, so content needs no extra classes. */
export function HeroStars() {
  return (
    <div
      aria-hidden
      style={{ position: "absolute", inset: 0, zIndex: -1, overflow: "hidden", pointerEvents: "none", borderRadius: "inherit" }}
    >
      <div className="rox-stars" style={{ width: 2, height: 2, ...layer(STARS_SMALL, "22s") }} />
      <div className="rox-stars" style={{ width: 3, height: 3, ...layer(STARS_MEDIUM, "36s") }} />
      <div className="rox-stars" style={{ width: 4, height: 4, ...layer(STARS_BIG, "50s") }} />
    </div>
  );
}
