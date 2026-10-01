import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  contentLanguagesOf,
  homeEndpoint,
  negotiationReport,
  providerOf,
  renderingOf,
  siteResultBlocks,
} from './astral-site';

/**
 * Read against the real manifest, not a fixture of one.
 *
 * `apps/landing/public/.well-known/uadp.json` is the document the live site
 * serves. A fixture would let this file go on passing after the landing's
 * navigation block was restructured, which is the exact change that would break
 * the first run — so the test reads the bytes that ship.
 */
const manifest: unknown = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../landing/public/.well-known/uadp.json', import.meta.url)),
    'utf8',
  ),
);

describe("reading Astral's own manifest", () => {
  it('finds the endpoint of the node the site calls home', () => {
    expect(homeEndpoint(manifest)).toBe('/uadp/v1/page');
  });

  it('reads the languages the site says it has', () => {
    // English only, today. The point of reading it is that a Spanish user is told
    // so instead of being handed English prose unlabelled.
    expect(contentLanguagesOf(manifest)).toEqual(['en']);
  });

  it('carries the provider block through untouched', () => {
    expect(providerOf(manifest)).toMatchObject({
      name: 'PerseuSoft',
      domain: 'astral.perseusoft.tech',
    });
  });

  it('finds the declared theme, which is what the panel paints itself with', () => {
    const rendering = renderingOf(manifest) as { theme?: { palette?: Record<string, unknown> } };
    expect(rendering?.theme?.palette).toBeTruthy();
    expect(Object.keys(rendering!.theme!.palette!)).toContain('dark');
    expect(Object.keys(rendering!.theme!.palette!)).toContain('light');
  });

  it('hands the map blocks over in the shape every other transport uses', () => {
    const blocks = siteResultBlocks(manifest);
    expect(blocks.navigation).toBeTruthy();
    expect(blocks.i18n).toBeTruthy();
    expect(blocks.content_languages).toEqual(['en']);
    // Never the publisher's own logo URL: the mark is only ever loaded through
    // the gateway's proxy, and Astral's own site gets no exemption.
    expect(blocks.mark_url).toBeUndefined();
  });
});

describe('a manifest that says less', () => {
  it('returns no endpoint when there is no navigation block', () => {
    expect(homeEndpoint({ service_id: 'x' })).toBeNull();
  });

  it('returns no endpoint when the home node has none', () => {
    expect(
      homeEndpoint({ navigation: { home: 'index', nodes: [{ id: 'index' }] } }),
    ).toBeNull();
  });

  it('falls back to the first root node when no home is named', () => {
    expect(
      homeEndpoint({
        navigation: { nodes: [{ id: 'deep', parent: 'root', endpoint: '/no' }, { id: 'root', endpoint: '/yes' }] },
      }),
    ).toBe('/yes');
  });

  it('declares no languages rather than inventing one', () => {
    expect(contentLanguagesOf({ languages: { default: 'en' } })).toEqual([]);
    expect(contentLanguagesOf({ languages: { content: ['en', 7] } })).toEqual([]);
  });

  it('survives junk where a block should be', () => {
    expect(homeEndpoint(null)).toBeNull();
    expect(homeEndpoint('nope')).toBeNull();
    expect(contentLanguagesOf([])).toEqual([]);
    expect(siteResultBlocks(undefined)).toEqual({});
  });
});

describe('what came back, and in what language', () => {
  it('says as_requested when the service answered in the language asked for', () => {
    const report = negotiationReport({
      requested: 'en',
      servedHeader: 'en',
      declared: ['en'],
    });
    expect(report.state).toBe('as_requested');
    expect(report.served).toBe('en');
    expect(report.served_declared).toBe(true);
  });

  it('says unsupported for a Spanish reader on an English-only service', () => {
    // The whole reason this is computed rather than assumed: `unsupported` is a
    // statement about the service, and it is what makes the panel say "this
    // service has no Spanish" instead of quietly showing English.
    const report = negotiationReport({
      requested: 'es',
      servedHeader: 'en',
      declared: ['en'],
    });
    expect(report.state).toBe('unsupported');
    expect(report.requested).toEqual(['es']);
    expect(report.served).toBe('en');
  });

  it('says fallback when the service never claimed not to have the language', () => {
    const report = negotiationReport({
      requested: 'es',
      servedHeader: 'en',
      declared: [],
    });
    expect(report.state).toBe('fallback');
  });

  it('says unknown when nothing labelled the answer at all', () => {
    const report = negotiationReport({
      requested: 'es',
      servedHeader: null,
      declared: ['en'],
    });
    expect(report.state).toBe('unknown');
    expect(report.served).toBeNull();
    expect(report.served_declared).toBe(false);
  });

  it('falls back to the manifest default, and marks it as not declared on the wire', () => {
    const report = negotiationReport({
      requested: 'en',
      servedHeader: null,
      declared: ['en'],
      manifestDefault: 'en',
    });
    expect(report.state).toBe('as_requested');
    expect(report.served).toBe('en');
    // The header did not say it, so nothing claims the header did.
    expect(report.served_declared).toBe(false);
    expect(report.content_language).toBeNull();
  });

  it('treats a regional variant as the same language', () => {
    expect(negotiationReport({ requested: 'es-ES', servedHeader: 'es', declared: ['es'] }).state)
      .toBe('as_requested');
  });

  it('builds an Accept-Language the service can read', () => {
    const report = negotiationReport({ requested: 'es', servedHeader: 'en', declared: ['en'] });
    expect(report.accept_language).toBe('es');
  });
});
