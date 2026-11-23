import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UserPreferencesSchema } from '@astral/uadp-core';
import { TEXT_SIZES, resolveTextSize, textSizeBasePx, textScale, textSizeVars } from './text-size';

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
      ['--font-body', '--font-caption', '--font-display', '--font-h1', '--font-h2', '--font-small', '--uadp-text-scale', 'font-size'],
    );
    const px = (v: Record<string, string>, k: string) => Number.parseFloat(v[k]!);
    const sizes = TEXT_SIZES.map((s) => px(textSizeVars(s) as Record<string, string>, '--font-body') || 14);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(textSizeVars('x-small')['--font-body']).toBe('12px');
  });
});

describe('text scale', () => {
  it('is 1 at normal and base/14 elsewhere', () => {
    expect(textScale('normal')).toBe(1);
    expect(textScale('large')).toBeCloseTo(16 / 14, 6);
    expect(textSizeVars('large')['--uadp-text-scale']).toBe('1.1429');
    expect(textSizeVars('large')['font-size']).toContain('var(--uadp-text-scale');
  });

  it('keeps every token inside the client floor', () => {
    for (const size of TEXT_SIZES) {
      for (const [name, value] of Object.entries(textSizeVars(size))) {
        if (!name.startsWith('--font-')) continue;
        const px = Number.parseFloat(value);
        expect(px).toBeGreaterThanOrEqual(10);
        expect(px).toBeLessThanOrEqual(34);
      }
    }
    expect(textSizeVars('x-small')['--font-caption']).toBe('10px');
  });
});

describe('no bare pixel font sizes in the renderer', () => {
  const root = join(__dirname, '..');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(ts|tsx)$/.test(name) && !/\.(test|client-spec)\./.test(name) ? [p] : [];
    });
  it('every font-size in px goes through --uadp-text-scale', () => {
    const bare = /font-size["']?\s*:\s*["']?[0-9.]+px/;
    const offenders: string[] = [];
    for (const file of walk(root)) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (bare.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line) && !line.includes('`body { font-size')) {
          offenders.push(`${file.slice(root.length)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
