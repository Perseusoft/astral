import { describe, expect, it } from 'vitest';
import { normalizeUserUrl } from '../store/browser';
import { hostOf, splitMatch, typedAddress } from './history-suggest';

describe('history suggest helpers', () => {
  it('typedAddress mirrors normalizeUserUrl', () => {
    expect(typedAddress('https://example.com/a')).toBe('https://example.com/a');
    expect(typedAddress(' example.com/path ')).toBe('https://example.com/path');
    expect(typedAddress('rust book')).toBeNull();
    expect(typedAddress('rust')).toBeNull();
    expect(typedAddress('')).toBeNull();
    // normalizeUserUrl treats host:port as a search, so nothing is noted.
    expect(typedAddress('localhost:4555')).toBeNull();
    expect(typedAddress('example.com:8080')).toBeNull();
  });

  it('typedAddress equals what normalizeUserUrl navigates to', () => {
    for (const input of ['example.com', 'http://a.dev/x?y=1', 'docs.rs/serde']) {
      expect(typedAddress(input)).toBe(normalizeUserUrl(input));
    }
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
