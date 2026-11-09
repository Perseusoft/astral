import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(pkgDir, p), 'utf8');
const json = (p: string) => JSON.parse(read(p)) as Record<string, unknown>;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function l10nKeys(): string[] {
  const keys = new Set<string>();
  for (const f of sources(join(pkgDir, 'src'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/l10n\.t\(\s*(['"])((?:\\.|(?!\1).)*)\1/gs)) {
      keys.add(m[2].replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n'));
    }
  }
  return [...keys];
}

describe('localisation', () => {
  it('translates every runtime string to Spanish, with the same placeholders', () => {
    const es = json('l10n/bundle.l10n.es.json');
    const keys = l10nKeys();
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys) {
      expect(es[k], k).toBeTypeOf('string');
      const ph = (s: string) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
      expect(ph(es[k] as string), k).toEqual(ph(k));
    }
    expect(Object.keys(es).filter((k) => !keys.includes(k)), 'unused translations').toEqual([]);
  });

  it('has every %key% of package.json in package.nls.json and package.nls.es.json', () => {
    const used = [...read('package.json').matchAll(/"%([\w.]+)%"/g)].map((m) => m[1]);
    const en = json('package.nls.json');
    const es = json('package.nls.es.json');
    for (const k of used) {
      expect(en[k], k).toBeTypeOf('string');
      expect(es[k], k).toBeTypeOf('string');
    }
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
  });
});
