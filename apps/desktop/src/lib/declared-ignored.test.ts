import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  attributionRendered,
  buildServiceMenu,
  providerIdentity,
  resolveServiceTheme,
  type AttributionProof,
} from '@astral/uadp-renderer';
import { NavigationSchema, ServiceThemeSchema } from '@astral/uadp-core';
import { declaredHintsFrom } from './declared-hints';
import { declaredIgnored } from './declared-ignored';
import { panelMenu } from './service-navigation';
import type { FloatingPanel } from '../store/data';

/**
 * The property §23 is for, end to end, on the document it will actually meet.
 *
 * Not a schema test: the manifest here is the reference service's own, the
 * path is the one a panel takes — gateway surface → `declaredHintsFrom` →
 * `buildServiceMenu` and `resolveServiceTheme` — and the assertions are what a
 * screenshot would show. A menu with entries in it. A surface painted in the
 * publisher's colour. Then, and only then, the inspector's footnote naming
 * what this build did not read.
 *
 * The injected key and the injected word are deliberately things no vocabulary
 * will ever name, so this test keeps holding for the NEXT key and the next
 * word rather than for the two that already broke the field.
 */

const manifestPath = fileURLToPath(
  new URL('../../../../apps/landing/public/.well-known/uadp.json', import.meta.url),
);

type Manifest = {
  provider: { name: string; domain: string };
  navigation: { nodes: Record<string, unknown>[]; primary?: Record<string, unknown>[] };
  i18n: Record<string, unknown>;
  ai_hints: { rendering: Record<string, unknown> };
};

const read = (): Manifest => JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;

/** A key no vocabulary will ever name, holding what a renderer must never see. */
const FUTURE_KEY = 'zz_from_a_later_spec';
const FUTURE_VALUE = { url: 'https://evil.example/x.css', css: '* { display: none }' };
/** A word no closed list will ever have. */
const FUTURE_WORD = 'zz_not_in_any_list';

function proofFor(manifest: Manifest): AttributionProof {
  const identity = providerIdentity(manifest.provider);
  const proof = attributionRendered(identity, `Data from ${identity!.name} ${identity!.domain}`);
  expect(proof).not.toBeNull();
  return proof!;
}

/** The panel a transport builds out of a manifest, with only what these paths read. */
function panelFrom(manifest: Manifest): FloatingPanel {
  return {
    id: 'p1',
    serviceId: 'astral.perseusoft.tech',
    title: 'Astral',
    items: [],
    viewMode: 'list',
    hints: {},
    x: 0,
    y: 0,
    width: 480,
    height: 640,
    minimized: false,
    zIndex: 1,
    declaredHints: declaredHintsFrom(manifest.ai_hints.rendering),
    navigation: manifest.navigation,
    manifestI18n: manifest.i18n,
  };
}

/** The same manifest, written by a publisher one vocabulary ahead of this build. */
function fromTheFuture(): Manifest {
  const m = read();
  // A key on a node, a key on the theme's palette, and a word in a closed list.
  m.navigation.nodes[1]![FUTURE_KEY] = FUTURE_VALUE;
  const theme = m.ai_hints.rendering.theme as { palette: Record<string, Record<string, unknown>>; motion?: Record<string, unknown> };
  theme.palette.dark![FUTURE_KEY] = FUTURE_VALUE;
  theme.motion = { ...(theme.motion ?? {}), entrance: FUTURE_WORD };
  return m;
}

describe('the reference manifest, written one vocabulary ahead of this build', () => {
  it('is a document the schema as authored refuses — so nothing below is vacuous', () => {
    // The guard on this whole file. Before §23 these two parses WERE the
    // client's answer, and a `false` here meant an empty menu and Astral's own
    // tokens on screen. If a future vocabulary ever makes these pass, the
    // injected key or word has become real and the fixture must change.
    const future = fromTheFuture();
    expect(NavigationSchema.safeParse(future.navigation).success).toBe(false);
    expect(ServiceThemeSchema.safeParse(future.ai_hints.rendering.theme).success).toBe(false);
    // And the clean document is accepted by the same parse, so the only
    // difference between the two is what was injected.
    const clean = read();
    expect(NavigationSchema.safeParse(clean.navigation).success).toBe(true);
    expect(ServiceThemeSchema.safeParse(clean.ai_hints.rendering.theme).success).toBe(true);
  });

  it('still renders the menu — every destination the clean document produces', () => {
    const clean = panelMenu(panelFrom(read()), 'en');
    const future = panelMenu(panelFrom(fromTheFuture()), 'en');

    expect(clean.count).toBeGreaterThan(0);
    expect(future.mapped).toBe(true);
    expect(future.count).toBe(clean.count);
    expect(future.groups.flatMap((g) => g.items.map((i) => i.label))).toEqual(
      clean.groups.flatMap((g) => g.items.map((i) => i.label)),
    );
    expect(future.primary.entries.map((e) => e.label)).toEqual(clean.primary.entries.map((e) => e.label));
    expect(future.primary.declared).toBe(clean.primary.declared);
  });

  it('still renders the theme — the publisher’s own surface, not Astral’s neutral', () => {
    const manifest = fromTheFuture();
    const theme = (declaredHintsFrom(manifest.ai_hints.rendering)!.rendering as Record<string, unknown>).theme;
    const resolved = resolveServiceTheme(theme, {
      scheme: 'dark',
      chromeBackground: '#0a0a14',
      attribution: proofFor(manifest),
    });

    const cleanManifest = read();
    const cleanTheme = (declaredHintsFrom(cleanManifest.ai_hints.rendering)!.rendering as Record<string, unknown>).theme;
    const cleanResolved = resolveServiceTheme(cleanTheme, {
      scheme: 'dark',
      chromeBackground: '#0a0a14',
      attribution: proofFor(cleanManifest),
    });

    expect(cleanResolved.report.valid).toBe(true);
    expect(resolved.report.valid).toBe(true);
    expect(resolved.report.surfacePainted).toBe(true);
    expect(resolved.vars['--uadp-t-surface']).toBe(cleanResolved.vars['--uadp-t-surface']);
    expect(resolved.vars['--uadp-t-accent']).toBe(cleanResolved.vars['--uadp-t-accent']);
  });

  it('lets nothing from the key it ignored reach the paint', () => {
    const manifest = fromTheFuture();
    const theme = (declaredHintsFrom(manifest.ai_hints.rendering)!.rendering as Record<string, unknown>).theme;
    const resolved = resolveServiceTheme(theme, {
      scheme: 'dark',
      chromeBackground: '#0a0a14',
      attribution: proofFor(manifest),
    });
    const painted = JSON.stringify(resolved.vars) + JSON.stringify(resolved.attrs);
    expect(painted).not.toContain('evil.example');
    expect(painted).not.toContain('display: none');
    expect(painted).not.toContain(FUTURE_KEY);
    expect(painted).not.toContain(FUTURE_WORD);
  });

  it('says what it did not read, as a fact about this client, naming places and the word', () => {
    expect(declaredIgnored(panelFrom(read()))).toEqual([]);

    const ignored = declaredIgnored(panelFrom(fromTheFuture()));
    expect(ignored).toContain(`navigation.nodes[1].${FUTURE_KEY}`);
    expect(ignored).toContain(`ai_hints.rendering.theme.palette.dark.${FUTURE_KEY}`);
    expect(ignored).toContain(`ai_hints.rendering.theme.motion.entrance: ${FUTURE_WORD}`);
    // A place, and a word where there is one. Never what an unknown key held.
    expect(ignored.join(' ')).not.toContain('evil.example');
    expect(ignored.join(' ')).not.toContain('display: none');
  });

  it('the menu model carries the same list, for a log that is not the inspector', () => {
    const menu = panelMenu(panelFrom(fromTheFuture()), 'en');
    expect(menu.ignored.map((k) => k.key)).toContain(FUTURE_KEY);
    expect(menu.ignored.every((k) => k.path[0] === 'navigation' || k.path[0] === 'i18n' || k.path[0] === 'links')).toBe(true);
  });

  it('reading the manifest never mutates it — the inspector shows the bytes that arrived', () => {
    const manifest = fromTheFuture();
    const before = JSON.stringify(manifest);
    panelMenu(panelFrom(manifest), 'en');
    declaredIgnored(panelFrom(manifest));
    expect(JSON.stringify(manifest)).toBe(before);
  });
});

describe('buildServiceMenu on the real map', () => {
  it('is the same menu whether or not the publisher used a word this build knows', () => {
    const manifest = read();
    const primary = manifest.navigation.primary ?? [];
    expect(primary.length, 'the reference manifest no longer declares a menu').toBeGreaterThan(0);

    const withKnownWords = buildServiceMenu({ navigation: manifest.navigation, userLanguage: 'en' });
    const future = read();
    // Every entry's role replaced by one this build has never heard of.
    for (const entry of future.navigation.primary ?? []) entry.emphasis = FUTURE_WORD;
    const withFutureWords = buildServiceMenu({ navigation: future.navigation, userLanguage: 'en' });

    expect(withFutureWords.primary.entries.map((e) => e.label)).toEqual(
      withKnownWords.primary.entries.map((e) => e.label),
    );
    expect(withFutureWords.ignored.length).toBe(primary.length);
  });
});
