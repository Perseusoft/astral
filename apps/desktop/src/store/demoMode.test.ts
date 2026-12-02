import { describe, expect, it } from 'vitest';
import { readDemoMode } from './demoMode';

const KEY = 'astral:session:demoMode';
const storeWith = (value: string | null) => ({ getItem: (k: string) => (k === KEY ? value : null) });

describe('readDemoMode', () => {
  it('reads false when the key is absent (never chose)', () => {
    expect(readDemoMode(storeWith(null))).toBe(false);
  });

  it('reads true when "true" is stored', () => {
    expect(readDemoMode(storeWith('true'))).toBe(true);
  });

  it('reads false when "false" is stored', () => {
    expect(readDemoMode(storeWith('false'))).toBe(false);
  });

  it('reads false when storage is unavailable or throws', () => {
    expect(readDemoMode(undefined)).toBe(false);
    expect(readDemoMode({ getItem: () => { throw new Error('denied'); } })).toBe(false);
  });
});
