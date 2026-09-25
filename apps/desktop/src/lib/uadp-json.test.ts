import { describe, expect, it } from 'vitest';
import {
  BASE_FIELDS,
  MAX_ARRAY_ITEMS,
  MAX_CHARS,
  MAX_LINES,
  parseJsonLine,
  stringifyCapped,
  toCappedLines,
} from './uadp-json';

/**
 * The inspector renders JSON that came off the wire from a service we do not
 * control. These tests cover the three ways that payload could take the panel
 * down — an enormous array, a huge blob, a cycle — plus the line parsing that
 * decides which keys are highlighted as UADP base fields.
 */
describe('stringifyCapped', () => {
  it('pretty-prints small objects untouched', () => {
    const { text, truncated } = stringifyCapped({ uadp_type: 'uadp:post', id: 'p1' });
    expect(truncated).toBe(false);
    expect(text).toBe('{\n  "uadp_type": "uadp:post",\n  "id": "p1"\n}');
  });

  it('truncates long arrays and says so', () => {
    const items = Array.from({ length: 200 }, (_, i) => i);
    const { text, truncated } = stringifyCapped({ items });
    expect(truncated).toBe(true);
    const parsed = JSON.parse(text) as { items: unknown[] };
    expect(parsed.items).toHaveLength(MAX_ARRAY_ITEMS + 1);
    expect(parsed.items[MAX_ARRAY_ITEMS]).toBe(`… +${200 - MAX_ARRAY_ITEMS}`);
  });

  it('leaves an array at exactly the cap alone', () => {
    const items = Array.from({ length: MAX_ARRAY_ITEMS }, (_, i) => i);
    const { truncated } = stringifyCapped({ items });
    expect(truncated).toBe(false);
  });

  it('caps the serialised text by characters', () => {
    const { text, truncated } = stringifyCapped({ blob: 'x'.repeat(MAX_CHARS * 2) });
    expect(truncated).toBe(true);
    expect(text.length).toBe(MAX_CHARS);
  });

  it('survives a cycle instead of throwing', () => {
    const node: Record<string, unknown> = { id: 'a' };
    node.self = node;
    const { text } = stringifyCapped(node);
    expect(text).toContain('[circular]');
  });

  it('survives a value stringify refuses', () => {
    expect(() => stringifyCapped({ big: BigInt(1) })).not.toThrow();
  });
});

describe('toCappedLines', () => {
  it('caps the line count and flags the cut', () => {
    // One key per line, well past the line cap.
    const wide = Object.fromEntries(
      Array.from({ length: MAX_LINES * 2 }, (_, i) => [`k${i}`, i]),
    );
    const { lines, truncated } = toCappedLines(wide);
    expect(lines).toHaveLength(MAX_LINES);
    expect(truncated).toBe(true);
  });

  it('does not flag output that fits', () => {
    const { lines, truncated } = toCappedLines({ id: 'p1' });
    expect(truncated).toBe(false);
    expect(lines).toEqual(['{', '  "id": "p1"', '}']);
  });
});

describe('parseJsonLine', () => {
  it('splits a top-level key/value pair', () => {
    const parts = parseJsonLine('  "uadp_type": "uadp:post",');
    expect(parts.key).toBe('uadp_type');
    expect(parts.indent).toBe('  ');
    expect(parts.separator).toBe(': ');
    expect(parts.rest).toBe('"uadp:post",');
    expect(parts.topLevel).toBe(true);
  });

  it('does not treat a nested key as top level', () => {
    expect(parseJsonLine('    "id": "x"').topLevel).toBe(false);
  });

  it('handles lines with no key', () => {
    const parts = parseJsonLine('}');
    expect(parts.key).toBeUndefined();
    expect(parts.topLevel).toBe(false);
    expect(parts.rest).toBe('}');
  });

  it('round-trips every line of a real-shaped object', () => {
    const { lines } = toCappedLines({
      uadp_type: 'uadp:transaction',
      id: 'tx_1',
      ext: { 'ext.bank.blik_phone': '+48 600 000 000' },
    });
    for (const line of lines) {
      const p = parseJsonLine(line);
      const rebuilt = p.key === undefined
        ? p.indent + p.rest
        : `${p.indent}"${p.key}"${p.separator}${p.rest}`;
      expect(rebuilt).toBe(line);
    }
  });

  it('marks exactly the four guaranteed UADP base fields', () => {
    expect([...BASE_FIELDS]).toEqual(['uadp_type', 'id', 'ts', 'label']);
  });
});
