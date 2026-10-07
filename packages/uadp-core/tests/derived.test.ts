import { describe, expect, it } from 'vitest';
import {
  DerivedSchema,
  UadpObjectSchema,
  UadpWebPageSchema,
  ignoredKeyPath,
  isDerived,
  lintBlock,
  readBlock,
  stripClientDerivations,
} from '../src/index';

// What `crates/prism` emits for a real page (tests/snapshots/vimeo_video.json),
// trimmed to the envelope.
const vimeo = {
  uadp_type: 'uadp:media_item',
  uadp_version: '1.0',
  id: 'https://vimeo.com/22439234',
  ts: 1791400000,
  label: 'The Mountain',
  ext: {},
  type: 'video',
  title: 'The Mountain',
  links: [{ rel: 'canonical', href: 'https://vimeo.com/22439234' }],
  derived: {
    by: 'client',
    from: 'https://vimeo.com/22439234',
    method: 'declared',
    engine: 'prism/0.1.5',
    ts: 1791400000,
    signals: ['og:video.other', 'html:h1', 'html:lang', 'meta:description', 'link:canonical'],
    synthesized: ['$.ts'],
  },
};

describe('derived — the mark a transformation carries', () => {
  it("reads what prism emits, and the base object accepts it", () => {
    expect(DerivedSchema.safeParse(vimeo.derived).success).toBe(true);
    expect(UadpObjectSchema.safeParse(vimeo).success).toBe(true);
    expect(isDerived(vimeo)).toBe(true);
    expect(isDerived({ ...vimeo, derived: undefined })).toBe(false);
  });

  it('a signal is a token and `from` is an http(s) URL — never free text, never another scheme', () => {
    expect(DerivedSchema.safeParse({ ...vimeo.derived, signals: ['has a space'] }).success).toBe(false);
    expect(DerivedSchema.safeParse({ ...vimeo.derived, signals: ['https://evil.example/x'] }).success).toBe(false);
    expect(DerivedSchema.safeParse({ ...vimeo.derived, from: 'javascript:alert(1)' }).success).toBe(false);
    expect(DerivedSchema.safeParse({ ...vimeo.derived, engine: 'https://x' }).success).toBe(false);
  });

  it('a method word this client has never seen costs the word, not the mark (§23.7, §24.4)', () => {
    const newer = { ...vimeo.derived, method: 'oracle' };
    const read = readBlock(DerivedSchema, newer);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.data.method).toBeUndefined();
    expect(read.data.by).toBe('client');
    expect(read.data.from).toBe(vimeo.derived.from);
    expect(read.ignored.map(ignoredKeyPath)).toEqual(['method: oracle']);
    // …and a publisher is told, loudly.
    expect(lintBlock(DerivedSchema, newer).ok).toBe(false);
  });

  it('an unknown key is dropped and reported; the block survives', () => {
    const read = readBlock(DerivedSchema, { ...vimeo.derived, confidence: 0.93 });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.ignored.map(ignoredKeyPath)).toEqual(['confidence']);
    expect(JSON.stringify(read.data)).not.toContain('0.93');
  });

  it('a service may not borrow the client\'s word: by: "client" is stripped on ingest, by: "service" is kept', () => {
    const fromWire = [
      { ...vimeo, derived: { ...vimeo.derived, by: 'client' } },
      { ...vimeo, id: 'x', derived: { ...vimeo.derived, by: 'service' } },
      { ...vimeo, id: 'y', derived: undefined },
    ] as Record<string, unknown>[];
    expect(stripClientDerivations(fromWire)).toBe(1);
    expect(fromWire[0].derived).toBeUndefined();
    expect((fromWire[1].derived as { by: string }).by).toBe('service');
  });

  it('uadp:web_page is the floor and validates as prism emits it', () => {
    const page = {
      uadp_type: 'uadp:web_page',
      uadp_version: '1.0',
      id: 'https://news.ycombinator.com/item?id=42823568',
      ts: 1791400000,
      label: 'DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via RL | Hacker News',
      ext: {},
      url: 'https://news.ycombinator.com/item?id=42823568',
      title: 'DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via RL | Hacker News',
      domain: 'news.ycombinator.com',
      links: [{ rel: 'canonical', href: 'https://news.ycombinator.com/item?id=42823568' }],
      derived: { by: 'client', from: 'https://news.ycombinator.com/item?id=42823568', method: 'declared', ts: 1791400000, signals: ['html:title', 'html:lang'] },
    };
    expect(UadpWebPageSchema.safeParse(page).success).toBe(true);
  });
});
