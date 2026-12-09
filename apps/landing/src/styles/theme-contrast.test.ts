/**
 * Contrast floor for the landing's light and dark palettes.
 *
 * The tokens are read from `global.css` itself, not copied, so a changed or renamed
 * token is measured (or fails here) instead of being skipped. Maths: WCAG 2.1
 * relative luminance and contrast ratio, as in apps/desktop/src/styles/theme-contrast.test.ts.
 *
 * Why the light palette needs its own text tokens: the brand amber #ffb84d is 1.7:1 on
 * white. In light it is a fill under dark text only; amber text and thin lines use
 * `--accent-ink` / `--accent-line`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./global.css", import.meta.url)), "utf8");

/** Body of the first rule whose selector text is exactly `selector`. */
function ruleBody(selector: string, from = 0): string {
  const start = css.indexOf(`${selector} {`, from);
  if (start < 0) throw new Error(`rule not found in global.css: ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function tokens(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+?);/g)) out[m[1]] = m[2].replace(/\/\*.*?\*\//g, "").trim();
  return out;
}

const dark = tokens(ruleBody(':root,\n[data-theme="dark"]'));
const light = tokens(ruleBody('[data-theme="light"]'));
const mediaLightStart = css.indexOf("@media (prefers-color-scheme: light) {");
const lightNoJs = tokens(ruleBody(":root:not([data-theme])", mediaLightStart));
// The home page and the footer lift the muted grays in dark (`html[data-theme="dark"] :is(.landing-page, .site-footer)`).
const darkLifted = { ...dark, ...tokens(ruleBody('html[data-theme="dark"] :is(.landing-page, .site-footer),\n:is(.landing-page, .site-footer) [data-theme="dark"]')) };

function oklchToRgb(l: number, c: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return lin.map((v) => {
    const c2 = Math.min(1, Math.max(0, v));
    return 255 * (c2 <= 0.0031308 ? 12.92 * c2 : 1.055 * c2 ** (1 / 2.4) - 0.055);
  }) as [number, number, number];
}

function rgb(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as [number, number, number];
  const ok = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (ok) return oklchToRgb(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]));
  throw new Error(`unsupported colour in global.css tokens: ${value}`);
}

function luminance(value: string): number {
  const [r, g, b] = rgb(value).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ["bg", "surface", "surface-2"] as const;
const TEXT = ["fg", "fg-muted", "fg-subtle", "accent-ink", "teal-ink"] as const;

describe("landing theme tokens", () => {
  it("define the same names in dark and light", () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
  });

  it("give the no-JavaScript light palette the same values as [data-theme=light]", () => {
    expect(lightNoJs).toEqual(light);
  });
});

describe("light palette contrast", () => {
  for (const token of TEXT) {
    for (const surface of SURFACES) {
      it(`${token} is at least 4.5:1 on ${surface}`, () => {
        expect(ratio(light[token], light[surface])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  for (const surface of SURFACES) {
    it(`accent-line is at least 3:1 on ${surface}`, () => {
      expect(ratio(light["accent-line"], light[surface])).toBeGreaterThanOrEqual(3);
    });
  }

  it("keeps the other text and graphic tokens legible on every surface", () => {
    for (const token of ["fg-soft", "fg-body", "fg-faint", "fg-action", "tangerine-ink", "horizon-ink", "neutral-ink", "grad-from", "grad-to"]) {
      for (const surface of SURFACES) expect(ratio(light[token], light[surface]), `${token} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const token of ["horizon-line", "tangerine-line", "focus-ring", "dot"]) {
      for (const surface of SURFACES) expect(ratio(light[token], light[surface]), `${token} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps dark ink on the amber fill of the primary button", () => {
    expect(ratio(light["on-accent-strong"], light.accent)).toBeGreaterThanOrEqual(7);
  });
});

describe("dark palette contrast", () => {
  // The home page and the footer use the lifted grays: every text token clears 4.5:1 there.
  for (const token of TEXT) {
    for (const surface of SURFACES) {
      it(`${token} is at least 4.5:1 on ${surface} (home and footer)`, () => {
        expect(ratio(darkLifted[token], darkLifted[surface])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  // The other pages keep the Tailwind grays in dark (not changed by the light-mode work).
  // `--fg-subtle` (gray-500) is 3.8:1 to 4.1:1 there: a known gap, pinned so it cannot get worse.
  for (const token of TEXT) {
    for (const surface of SURFACES) {
      const floor = token === "fg-subtle" ? 3.8 : 4.5;
      it(`${token} is at least ${floor}:1 on ${surface} (other pages)`, () => {
        expect(ratio(dark[token], dark[surface])).toBeGreaterThanOrEqual(floor);
      });
    }
  }
});
