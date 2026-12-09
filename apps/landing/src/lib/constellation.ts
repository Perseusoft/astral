/**
 * Build-time generator for the background constellation (Constellation.astro).
 *
 * Pure and seeded: the same seed always returns the same field, so the HTML is
 * reproducible and there is no runtime JS. Coordinates are percentages of the
 * box, so the field spreads over any aspect ratio without stretching the dots.
 */

export interface Star {
  /** Percent of the box width / height, one decimal. */
  x: number;
  y: number;
  /** Radius in px. */
  r: number;
  /** Base opacity, 0.55 to 1: the theme scales it into the 10-18% (light) range. */
  o: number;
  /** True for the stars kept below 600 px (the others are hidden by CSS). */
  keep: boolean;
  /** 0 = static, 1..3 = twinkle speed class. */
  twinkle: 0 | 1 | 2 | 3;
  /** Negative animation delay in seconds (twinkle stars only). */
  delay: number;
}

export interface Constellation {
  stars: Star[];
  /** The two brighter nodes: the agent and the user. */
  agent: { x: number; y: number };
  you: { x: number; y: number };
  /** Path in a 0..100 box, drawn from the agent to the user. */
  path: string;
}

export const STAR_COUNT = 60;
export const TWINKLE_COUNT = 9;

/** mulberry32: tiny seeded PRNG, enough for a decorative layout. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function buildConstellation(
  seed: number,
  nodes: { agent: [number, number]; you: [number, number] } = { agent: [14, 74], you: [86, 24] },
): Constellation {
  const rand = rng(seed);
  const stars: Star[] = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    // A jittered grid (10 x 6 cells) keeps the stars spread out instead of clumped.
    const cx = (i % 10) + rand();
    const cy = Math.floor(i / 10) + rand();
    stars.push({
      x: round1((cx / 10) * 100),
      y: round1((cy / 6) * 100),
      r: rand() < 0.2 ? 1.4 : 1,
      o: round1(0.55 + rand() * 0.45),
      keep: i % 2 === 0,
      twinkle: 0,
      delay: 0,
    });
  }
  // Twinkle a spread-out subset: every 7th star, offset by the seed, up to the budget.
  const offset = Math.floor(rand() * 7);
  let n = 0;
  for (let i = offset; i < stars.length && n < TWINKLE_COUNT; i += 6) {
    stars[i].twinkle = ((n % 3) + 1) as 1 | 2 | 3;
    stars[i].delay = -round1(rand() * 9);
    n++;
  }
  const [ax, ay] = nodes.agent;
  const [yx, yy] = nodes.you;
  // One gentle quadratic curve; the control point sits above the chord.
  const mx = round1((ax + yx) / 2);
  const my = round1((ay + yy) / 2 - 18);
  return {
    stars,
    agent: { x: ax, y: ay },
    you: { x: yx, y: yy },
    path: `M${ax} ${ay}Q${mx} ${my} ${yx} ${yy}`,
  };
}
