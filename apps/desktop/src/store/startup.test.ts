import { describe, expect, it } from 'vitest';
import { STARTUP_KEY, parseStartupMode, readStartupMode } from './startup';

describe('startup mode', () => {
  it('defaults to continue', () => {
    expect(readStartupMode({ getItem: () => null })).toBe('continue');
    expect(parseStartupMode('whatever')).toBe('continue');
  });
  it('reads fresh', () => {
    expect(readStartupMode({ getItem: (k) => (k === STARTUP_KEY ? 'fresh' : null) })).toBe('fresh');
  });
  it('tolerates a throwing storage', () => {
    expect(readStartupMode({ getItem: () => { throw new Error('denied'); } })).toBe('continue');
    expect(readStartupMode(undefined)).toBe('continue');
  });
});
