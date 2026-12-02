import { describe, expect, it } from 'vitest';
import { planHeader, type HeaderItem } from './panel-header-layout';

const ITEMS: HeaderItem[] = [
  { id: 'ai', full: 100, compact: 28 },
  { id: 'errors', full: 40, compact: 40 },
  { id: 'profile', full: 100, compact: 24 },
  { id: 'source', full: 70, compact: 24 },
  { id: 'memory', full: 70, compact: 28 },
];

describe('planHeader', () => {
  it('changes nothing when everything fits', () => {
    const p = planHeader(900, 200, ITEMS, false);
    expect(p.compact.size).toBe(0);
    expect(p.overflow.size).toBe(0);
  });

  it('compacts the least important text first, before moving anything', () => {
    const p = planHeader(200 + 56 + 306, 200, ITEMS, false);
    expect([...p.compact]).toEqual(['memory', 'source']);
    expect(p.overflow.size).toBe(0);
  });

  it('overflows in priority order and never the AI indicator', () => {
    const p = planHeader(10, 200, ITEMS, true);
    expect([...p.overflow]).toEqual(['memory', 'source', 'profile', 'errors']);
    expect(p.overflow.has('ai')).toBe(false);
    expect(p.compact.has('ai')).toBe(true);
  });

  it('keeps errors and the AI indicator while lesser items leave', () => {
    const p = planHeader(200 + 56 + 24 + 28 + 40, 200, ITEMS, true);
    expect(p.overflow.has('errors')).toBe(false);
    expect(p.overflow.has('profile')).toBe(true);
  });

  it('does nothing for an unmeasured width', () => {
    expect(planHeader(0, 200, ITEMS, true).overflow.size).toBe(0);
  });
});
