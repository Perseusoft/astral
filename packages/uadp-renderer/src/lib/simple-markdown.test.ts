import { describe, expect, it } from 'vitest';
import { parseMarkdownSpans, parseSimpleMarkdown } from './simple-markdown';
import { contrastRatio, readableAccent } from './astral-theme';

describe('parseSimpleMarkdown', () => {
  it('parses the protocol section the service actually publishes', () => {
    const blocks = parseSimpleMarkdown(
      '- Every service publishes a manifest at `/.well-known/uadp.json`.\n' +
        '- All responses use UADP+JSON with a `uadp_type` field, so rendering is uniform.',
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('list');
    if (blocks[0].kind !== 'list') return;
    expect(blocks[0].items).toHaveLength(2);
    expect(blocks[0].items[0].map((s) => s.kind)).toEqual(['text', 'code', 'text']);
    expect(blocks[0].items[0][1].value).toBe('/.well-known/uadp.json');
  });

  it('treats a plain line as a paragraph', () => {
    const blocks = parseSimpleMarkdown('A lightweight open protocol.');
    expect(blocks).toEqual([
      { kind: 'paragraph', spans: [{ kind: 'text', value: 'A lightweight open protocol.' }] },
    ]);
  });

  it('separates a paragraph from a following list', () => {
    const blocks = parseSimpleMarkdown('Intro line.\n\n- one\n- two');
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'list']);
  });

  it('joins wrapped paragraph lines with a space', () => {
    const blocks = parseSimpleMarkdown('first half\nsecond half');
    expect(blocks[0].kind === 'paragraph' && blocks[0].spans[0].value).toBe(
      'first half second half',
    );
  });

  it('returns nothing for empty input', () => {
    expect(parseSimpleMarkdown('')).toEqual([]);
  });
});

describe('parseMarkdownSpans', () => {
  it('keeps unmatched backticks as literal text instead of eating them', () => {
    expect(parseMarkdownSpans('a ` dangling tick')).toEqual([
      { kind: 'text', value: 'a ` dangling tick' },
    ]);
  });

  it('reads bold', () => {
    expect(parseMarkdownSpans('a **b** c')).toEqual([
      { kind: 'text', value: 'a ' },
      { kind: 'strong', value: 'b' },
      { kind: 'text', value: ' c' },
    ]);
  });
});

describe('readableAccent', () => {
  const DARK = '#0a0a14';
  const LIGHT = '#f5f5f7';
  // The accents Astral's manifest declares for its own objects.
  const ACCENTS = ['#FF7A3D', '#FFB84D', '#00C9DB', '#34D399', '#C084FC'];

  it('leaves an accent alone when it already reads on the dark theme', () => {
    expect(readableAccent('#FFB84D', DARK)).toBe('#FFB84D');
  });

  it('makes every declared accent legible as text on both themes', () => {
    for (const accent of ACCENTS) {
      for (const bg of [DARK, LIGHT]) {
        const ink = readableAccent(accent, bg);
        const rgb = (hex: string) => ({
          r: Number.parseInt(hex.slice(1, 3), 16),
          g: Number.parseInt(hex.slice(3, 5), 16),
          b: Number.parseInt(hex.slice(5, 7), 16),
        });
        expect(
          contrastRatio(rgb(ink), rgb(bg)),
          `${accent} on ${bg} resolved to ${ink}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('darkens rather than lightens on a light page', () => {
    expect(readableAccent('#FFB84D', LIGHT)).not.toBe('#FFB84D');
  });

  it('passes a colour it cannot parse straight through', () => {
    expect(readableAccent('var(--accent)', LIGHT)).toBe('var(--accent)');
  });
});
