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
  setTextSize,
  textSize,
} from './render-prefs';
import { textSizeVars } from '@astral/uadp-renderer';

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

  it('leaves the chrome escape hatch to the package that owns the rebinding', () => {
    // The `--astral-own-*` aliases and `.astral-chrome` moved to
    // `@astral/uadp-renderer`, next to the resolver whose token list they have to
    // match. Asserted here as an absence so this sheet cannot quietly grow a
    // second, stale copy — see `packages/uadp-renderer/src/lib/chrome-tokens.test.ts`
    // for the assertions that now cover it.
    expect(RENDER_PREFS_CSS).not.toContain('--astral-own');
    expect(RENDER_PREFS_CSS).not.toContain('.astral-chrome');
  });
});

describe('text size (font_size)', () => {
  it('defaults to normal, which adds no override', () => {
    expect(textSize()).toBe('normal');
    expect(textSizeVars(textSize())).toEqual({});
  });

  it('reaches the renderer as scaled type tokens when changed', () => {
    setTextSize('x-large');
    expect(textSize()).toBe('x-large');
    expect(textSizeVars(textSize())['--font-body']).toBe('18px');
    setTextSize('small');
    expect(textSizeVars(textSize())['--font-body']).toBe('13px');
    setTextSize('normal');
  });

  it('refuses a value it does not know', () => {
    setTextSize('x-large');
    setTextSize('gigantic');
    expect(textSize()).toBe('normal');
  });
});
