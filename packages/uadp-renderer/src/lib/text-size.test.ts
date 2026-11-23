import { describe, expect, it } from 'vitest';
import { UserPreferencesSchema } from '@astral/uadp-core';
import { TEXT_SIZES, resolveTextSize, textSizeBasePx, textSizeVars } from './text-size';

describe('text size mapping', () => {
  it('keeps the three original protocol values and adds two steps', () => {
    expect(TEXT_SIZES).toEqual(['x-small', 'small', 'normal', 'large', 'x-large']);
    for (const font_size of ['small', 'normal', 'large', 'x-small', 'x-large']) {
      const r = UserPreferencesSchema.safeParse({ language: 'en', theme: 'auto', audio_enabled: false, font_size });
      expect(r.success).toBe(true);
    }
    expect(UserPreferencesSchema.safeParse({ language: 'en', theme: 'auto', audio_enabled: false, font_size: 'huge' }).success).toBe(false);
  });

  it('emits nothing at normal so the default output is unchanged', () => {
    expect(textSizeVars('normal')).toEqual({});
    expect(textSizeVars(undefined)).toEqual({});
    expect(textSizeBasePx('normal')).toBe(14);
  });

  it('falls back to normal for unknown values', () => {
    expect(resolveTextSize('enormous')).toBe('normal');
    expect(resolveTextSize(null)).toBe('normal');
    expect(textSizeBasePx('enormous')).toBe(14);
  });

  it('scales every type token with the base, in order', () => {
    expect(textSizeBasePx('x-large')).toBe(18);
    const large = textSizeVars('large');
    expect(large['--font-body']).toBe('16px');
    expect(Object.keys(large).sort()).toEqual(
      ['--font-body', '--font-caption', '--font-display', '--font-h1', '--font-h2', '--font-small'],
    );
    const px = (v: Record<string, string>, k: string) => Number.parseFloat(v[k]!);
    const sizes = TEXT_SIZES.map((s) => px(textSizeVars(s) as Record<string, string>, '--font-body') || 14);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(textSizeVars('x-small')['--font-body']).toBe('12px');
  });
});
