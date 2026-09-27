import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SERVICE_THEME,
  RENDER_PREFS_CSS,
  motionReduced,
  osReducedMotion,
  reduceMotionPref,
  resolveServiceThemeLevel,
  serviceTheme,
  setReduceMotion,
  setServiceTheme,
} from './render-prefs';

describe('service_theme', () => {
  it('defaults to full — a service that declares an identity gets to show it', () => {
    expect(DEFAULT_SERVICE_THEME).toBe('full');
    expect(serviceTheme()).toBe('full');
  });

  it('takes the three levels the protocol defines', () => {
    for (const level of ['full', 'palette_only', 'off'] as const) {
      setServiceTheme(level);
      expect(serviceTheme()).toBe(level);
    }
    setServiceTheme('full');
  });

  it('falls back to the default rather than trusting a stored value', () => {
    // A hand-edited localStorage entry, an older build, a sync from a newer
    // client: none of them may put a level the resolver does not understand
    // into a prop that decides how much of a service's identity is painted.
    expect(resolveServiceThemeLevel('palette')).toBe('full');
    expect(resolveServiceThemeLevel(null)).toBe('full');
    expect(resolveServiceThemeLevel(undefined)).toBe('full');
  });
});

describe('reduce_motion', () => {
  it('composes with the OS setting upward only', () => {
    // In this environment `matchMedia` does not exist, so the OS says nothing.
    expect(osReducedMotion()).toBe(false);

    setReduceMotion(true);
    expect(reduceMotionPref()).toBe(true);
    expect(motionReduced()).toBe(true);

    setReduceMotion(false);
    expect(motionReduced()).toBe(false);
  });
});

describe('the enforcement stylesheet', () => {
  it('zeroes every motion variable with !important', () => {
    // `!important` is the point: a service sets its motion variables inline on
    // the region root, and an inline declaration outranks everything except
    // this. Zeroing only the variables a given theme happens to use would leave
    // the rest live.
    for (const variable of [
      '--uadp-t-duration',
      '--uadp-t-duration-fast',
      '--uadp-t-stagger',
      '--uadp-t-translate',
      '--uadp-t-entrance-scale',
      '--uadp-t-press-scale',
      '--uadp-t-hover-scale',
    ]) {
      expect(RENDER_PREFS_CSS).toMatch(new RegExp(`${variable}: [^;]+ !important`));
    }
  });

  it('never re-enables motion — it only ever sets it to zero', () => {
    const block = RENDER_PREFS_CSS.slice(RENDER_PREFS_CSS.indexOf('.astral-reduce-motion'));
    expect(block).not.toMatch(/animation-duration: (?!1ms)/);
    expect(block).not.toMatch(/transition-duration: (?!1ms)/);
  });

  it('gives Astral chrome a way back to Astral tokens inside a themed region', () => {
    // The region rebinds Astral's own token names, so chrome rendered inside one
    // would be painted by the service unless it can read the originals. The
    // aliases are declared on :root, where a region cannot reach them.
    for (const token of ['--bg', '--surface-1', '--surface-2', '--text-primary', '--text-muted', '--accent', '--border-subtle']) {
      expect(RENDER_PREFS_CSS).toContain(`--astral-own${token.slice(1)}: var(${token});`);
      expect(RENDER_PREFS_CSS).toContain(`${token}: var(--astral-own${token.slice(1)});`);
    }
  });
});
