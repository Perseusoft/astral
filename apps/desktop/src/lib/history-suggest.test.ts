import { describe, expect, it } from 'vitest';
import { hostOf, splitMatch, typedAddress } from './history-suggest';

describe('history suggest helpers', () => {
  it('typedAddress accepts URLs and domains, not phrases', () => {
    expect(typedAddress('https://example.com/a')).toBe('https://example.com/a');
    expect(typedAddress(' example.com/path ')).toBe('https://example.com/path');
    expect(typedAddress('example.com:8080')).toBe('https://example.com:8080');
    expect(typedAddress('rust book')).toBeNull();
    expect(typedAddress('rust')).toBeNull();
    expect(typedAddress('')).toBeNull();
  });

  it('hostOf falls back to the input', () => {
    expect(hostOf('https://docs.rs/serde')).toBe('docs.rs');
    expect(hostOf('not a url')).toBe('not a url');
  });

  it('splitMatch splits around the first match, ignoring case', () => {
    expect(splitMatch('The Rust Book', 'rust')).toEqual(['The ', 'Rust', ' Book']);
    expect(splitMatch('abc', 'z')).toEqual(['abc', '', '']);
    expect(splitMatch('abc', ' ')).toEqual(['abc', '', '']);
  });
});
