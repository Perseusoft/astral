import { describe, expect, it } from 'vitest';
import { languageMarking } from './nav-language-mark';
import type { NavDestination } from './navigation-model';

/**
 * The bar used to say "Solo en Inglés" thirteen times, once per destination, on
 * a service that publishes thirteen English-only pages. Every one of those
 * marks was true and the set of them said nothing: a mark that is on everything
 * distinguishes nothing, and the reader stops seeing it before they reach the
 * one place it would have mattered.
 */

const node = (id: string, patch: Partial<NavDestination> = {}): NavDestination => ({
  key: id,
  node: id,
  label: id,
  depth: 0,
  languages: ['en'],
  readable: false,
  servedLanguage: 'en',
  from: 'navigation',
  ...patch,
});

describe('languageMarking', () => {
  it('says it once for the bar when every destination is in the same language', () => {
    const marking = languageMarking([node('a'), node('b'), node('c')]);
    expect(marking.bar).toBe('en');
    expect(marking.perNode(node('a'))).toBe(false);
  });

  it('marks the nodes that differ when the bar is not uniform', () => {
    const readable = node('es', { readable: true, servedLanguage: undefined });
    const marking = languageMarking([readable, node('en')]);
    expect(marking.bar).toBeNull();
    expect(marking.perNode(readable)).toBe(false);
    expect(marking.perNode(node('en'))).toBe(true);
  });

  it('refuses to generalise across two different languages', () => {
    const marking = languageMarking([node('a'), node('b', { servedLanguage: 'de' })]);
    expect(marking.bar).toBeNull();
    expect(marking.perNode(node('a'))).toBe(true);
  });

  it('says nothing when everything is readable', () => {
    const marking = languageMarking([
      node('a', { readable: true, servedLanguage: undefined }),
      node('b', { readable: true, servedLanguage: undefined }),
    ]);
    expect(marking.bar).toBeNull();
    expect(marking.perNode(node('a', { readable: true }))).toBe(false);
  });

  it('says nothing about an empty bar', () => {
    expect(languageMarking([]).bar).toBeNull();
  });

  it('marks a lone unreadable destination once, for the bar', () => {
    // One destination, unreadable: "for the bar" and "for that node" are the
    // same claim, and the bar is where it costs less and reads better.
    const marking = languageMarking([node('only')]);
    expect(marking.bar).toBe('en');
    expect(marking.perNode(node('only'))).toBe(false);
  });
});
