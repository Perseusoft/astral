import { describe, expect, it } from "vitest";
import { buildConstellation, STAR_COUNT, TWINKLE_COUNT } from "./constellation";

describe("buildConstellation", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    expect(buildConstellation(7)).toEqual(buildConstellation(7));
    expect(buildConstellation(7)).not.toEqual(buildConstellation(8));
  });

  it("stays within the star budget", () => {
    const c = buildConstellation(7);
    expect(c.stars).toHaveLength(STAR_COUNT);
    expect(c.stars.filter((s) => s.keep)).toHaveLength(STAR_COUNT / 2);
    const twinkling = c.stars.filter((s) => s.twinkle > 0);
    expect(twinkling.length).toBeGreaterThanOrEqual(8);
    expect(twinkling.length).toBeLessThanOrEqual(TWINKLE_COUNT);
    for (const s of c.stars) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(100);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(100);
      expect(s.o).toBeGreaterThanOrEqual(0.55);
      expect(s.o).toBeLessThanOrEqual(1);
    }
  });

  it("serialises to a small payload", () => {
    const c = buildConstellation(7);
    const svg = c.stars
      .map((s) => `<circle cx="${s.x}%" cy="${s.y}%" r="${s.r}" fill-opacity="${s.o}" class="c"/>`)
      .join("");
    expect(svg.length).toBeLessThan(5000);
    expect(c.path).toMatch(/^M[\d. ]+Q[\d. -]+$/);
  });
});
