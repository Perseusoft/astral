import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { en as siteEn } from '../../../apps/landing/src/i18n/site/en';
import {
  EndpointPathSchema,
  I18nOverlayLangSchema,
  LinkHrefSchema,
  LinkSchema,
  LinksSchema,
  NAVIGATION_FLOOR,
  NavigationSchema,
  NodeIdSchema,
  PrimaryEntrySchema,
  SectionIdSchema,
  UadpManifestSchema,
  UadpObjectSchema,
  UadpResponseSchema,
  checkNavigationLanguages,
  linkIsSameOrigin,
  nodeAncestors,
  nodeChildren,
  nodeLanguages,
  nodeShortLabel,
  primaryMenu,
  type NodeTranslation,
} from '../src/index';

// The reference implementation: Astral's own manifest and page files must validate as-is.
const landing = (rel: string) => fileURLToPath(new URL(`../../../apps/landing/public/${rel}`, import.meta.url));
const manifest = JSON.parse(readFileSync(landing('.well-known/uadp.json'), 'utf8')) as {
  base_url: string;
  navigation: unknown;
  i18n: { es: unknown };
  languages: { content: string[] };
  content_stats: { total_items: number; types: Record<string, number> };
  endpoints: { path: string }[];
};

const nav = () => NavigationSchema.parse(manifest.navigation);

describe('Navigation — reference manifest', () => {
  it('validates the navigation block of astral.perseusoft.tech', () => {
    const r = NavigationSchema.safeParse(manifest.navigation);
    expect(r.success, JSON.stringify(r.success ? null : r.error.issues)).toBe(true);
  });

  it('exposes all eleven pages of the landing, plus two structural groups', () => {
    const n = nav();
    const fetchable = n.nodes.filter((x) => x.endpoint);
    expect(fetchable).toHaveLength(11);
    expect(n.nodes.filter((x) => !x.endpoint).map((x) => x.id).sort()).toEqual(['use-cases', 'vs']);
    expect(n.home).toBe('index');
  });

  it('every fetchable node has a file on disk and an endpoint entry (static site: one file per node)', () => {
    const declared = new Set(manifest.endpoints.map((e) => e.path));
    for (const node of nav().nodes) {
      if (!node.endpoint) continue;
      expect(declared.has(node.endpoint), `${node.endpoint} missing from endpoints`).toBe(true);
      if (node.endpoint === '/uadp/v1/page') continue; // assembled at build time by page.json.ts
      const file = landing(node.endpoint.replace(/^\//, '') + '.json');
      expect(existsSync(file), `${file} missing`).toBe(true);
    }
  });

  it('page files agree with the manifest: node id, lang, up-links, and the type census', () => {
    const counts: Record<string, number> = {};
    let total = 0;
    for (const node of nav().nodes) {
      if (!node.endpoint || node.endpoint === '/uadp/v1/page') continue;
      const feed = JSON.parse(readFileSync(landing(node.endpoint.replace(/^\//, '') + '.json'), 'utf8'));
      const parsed = UadpResponseSchema.safeParse(feed);
      expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
      expect(feed.node).toBe(node.id);
      expect(feed.lang).toBe('en');
      expect(feed.total).toBe(feed.items.length);
      for (const item of feed.items as { id: string; uadp_type: string; links: { rel: string; node?: string; href: string }[]; ext: { astral: { page: string } } }[]) {
        const upLink = item.links.find((l) => l.rel === 'up');
        expect(upLink?.node, `${item.id} up-link`).toBe(node.id);
        expect(upLink?.href).toBe(node.endpoint);
        expect(item.ext.astral.page).toBe(node.id);
        counts[item.uadp_type] = (counts[item.uadp_type] ?? 0) + 1;
        total += 1;
      }
    }
    for (const name of ['overview', 'developers', 'flow', 'features', 'protocol', 'downloads']) {
      const feed = JSON.parse(readFileSync(landing(`uadp/v1/${name}.json`), 'utf8'));
      expect(feed.node).toBe('index');
      for (const item of feed.items as { uadp_type: string; links: { rel: string; node?: string }[] }[]) {
        expect(item.links.find((l) => l.rel === 'up')?.node).toBe('index');
        counts[item.uadp_type] = (counts[item.uadp_type] ?? 0) + 1;
        total += 1;
      }
    }
    expect(total).toBe(manifest.content_stats.total_items);
    expect(counts).toEqual(manifest.content_stats.types);
  });

  it('every link in every file is same-origin, and every node reference resolves', () => {
    const ids = new Set(nav().nodes.map((n) => n.id));
    for (const node of nav().nodes) {
      if (!node.endpoint || node.endpoint === '/uadp/v1/page') continue;
      const feed = JSON.parse(readFileSync(landing(node.endpoint.replace(/^\//, '') + '.json'), 'utf8'));
      const all = [...feed.links, ...feed.items.flatMap((i: { links: unknown[] }) => i.links)] as { href: string; node?: string }[];
      for (const l of all) {
        expect(linkIsSameOrigin(l.href, manifest.base_url), l.href).toBe(true);
        if (l.node) expect(ids.has(l.node), `unknown node ${l.node}`).toBe(true);
      }
    }
  });

  it('node languages never exceed what the manifest declares', () => {
    expect(checkNavigationLanguages(nav(), manifest.languages.content)).toEqual([]);
    for (const n of nav().nodes) expect(nodeLanguages(n, manifest.languages.content)).toEqual(['en']);
  });

  it('builds breadcrumbs from parent pointers', () => {
    const n = nav();
    expect(nodeAncestors(n, 'use-cases/banking').map((x) => x.id)).toEqual(['use-cases', 'index']);
    expect(nodeChildren(n, 'vs').map((x) => x.id)).toEqual(['vs/chrome', 'vs/arc', 'vs/dia']);
    expect(nodeAncestors(n, 'index')).toEqual([]);
  });
});

describe('NodeIdSchema', () => {
  it.each(['index', 'use-cases/banking', 'vs/chrome', 'a1', 'a_b-c/d'])('accepts %s', (id) => {
    expect(NodeIdSchema.safeParse(id).success).toBe(true);
  });
  it.each(['', '/index', 'Index', 'use cases', 'a//b', 'a/', '../etc', 'x'.repeat(65)])('rejects %j', (id) => {
    expect(NodeIdSchema.safeParse(id).success).toBe(false);
  });
});

describe('LinkSchema — a closed relation vocabulary, always followable', () => {
  it('accepts every relation with a relative href', () => {
    for (const rel of ['up', 'collection', 'item', 'next', 'prev', 'related', 'canonical', 'detail']) {
      expect(LinkSchema.safeParse({ rel, href: '/uadp/v1/pages/uadp' }).success).toBe(true);
    }
  });
  it('requires hreflang on alternate', () => {
    expect(LinkSchema.safeParse({ rel: 'alternate', href: '/uadp/v1/page' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'alternate', href: '/uadp/v1/page', hreflang: 'es' }).success).toBe(true);
  });
  it('rejects unknown relations, schemes and extra keys', () => {
    expect(LinkSchema.safeParse({ rel: 'self', href: '/x' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'up', href: 'javascript:alert(1)' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'up', href: 'ftp://x/y' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'up', href: 'uadp/v1/page' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'up', href: '/x', method: 'POST' }).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'up', href: '/x', body: {} }).success).toBe(false);
  });
  it('caps links per object at the floor', () => {
    const many = Array.from({ length: NAVIGATION_FLOOR.links_per_object_max + 1 }, () => ({ rel: 'related', href: '/x' }));
    expect(LinksSchema.safeParse(many).success).toBe(false);
    expect(LinksSchema.safeParse(many.slice(1)).success).toBe(true);
  });
});

describe('linkIsSameOrigin — what the client may follow on its own', () => {
  const base = 'https://astral.perseusoft.tech';
  it('allows relative paths and the manifest origin', () => {
    expect(linkIsSameOrigin('/uadp/v1/page', base)).toBe(true);
    expect(linkIsSameOrigin('https://astral.perseusoft.tech/manifesto', base)).toBe(true);
  });
  it('refuses other hosts, other schemes and other ports', () => {
    expect(linkIsSameOrigin('https://evil.example/uadp/v1/page', base)).toBe(false);
    expect(linkIsSameOrigin('http://astral.perseusoft.tech/x', base)).toBe(false);
    expect(linkIsSameOrigin('https://astral.perseusoft.tech:8443/x', base)).toBe(false);
    expect(linkIsSameOrigin('not a url', base)).toBe(false);
  });
});

describe('a leading slash is not an origin', () => {
  // Every string below begins with `/` and resolves to another host. The URL
  // parser is the authority on that — it is the resolution the client's own
  // fetch performs — so the table is checked against it first, and then against
  // every gate that is supposed to refuse it. A fix to the schema that left the
  // predicate believing `//evil.example/x` was local would pass half of this
  // and fail the other half, which is the point of asserting on both.
  const base = 'https://astral.perseusoft.tech';
  const escapes = [
    '//evil.example/uadp/v1/feed',
    '///evil.example/x',
    '/\\evil.example/x',
    '/\\/evil.example/x',
    '//evil.example',
  ];

  it.each(escapes)('%j really does resolve off-origin', (href) => {
    expect(new URL(href, base).host).toBe('evil.example');
  });

  it.each(escapes)('EndpointPathSchema refuses %j', (href) => {
    expect(EndpointPathSchema.safeParse(href).success).toBe(false);
  });

  it.each(escapes)('LinkHrefSchema refuses %j', (href) => {
    expect(LinkHrefSchema.safeParse(href).success).toBe(false);
    expect(LinkSchema.safeParse({ rel: 'collection', href }).success).toBe(false);
  });

  it.each(escapes)('linkIsSameOrigin refuses %j', (href) => {
    expect(linkIsSameOrigin(href, base)).toBe(false);
  });

  it.each(escapes)('a navigation node cannot declare %j as its endpoint', (href) => {
    const nodes = [{ id: 'index', label: 'Index', endpoint: href }];
    expect(NavigationSchema.safeParse({ home: 'index', nodes }).success).toBe(false);
  });

  // A backslash never belongs in a path, and it is how `/\host` gets read as
  // `//host`; refusing it wherever it appears is cheaper than reasoning about
  // which position is harmless today.
  it.each(['/uadp\\v1/feed', '/uadp/v1/feed\\', 'https://astral.perseusoft.tech\\@evil.example/x'])(
    'refuses the backslash in %j',
    (href) => {
      expect(EndpointPathSchema.safeParse(href).success).toBe(false);
      expect(LinkHrefSchema.safeParse(href).success).toBe(false);
    },
  );

  // Whitespace was already refused by both schemas, and it matters here for a
  // second reason: the URL parser strips tab, CR and LF before resolving, so
  // `/<CR>/host` becomes `//host` and lands on another origin.
  it.each(['/\tevil', '/\n/evil.example/x', '/\r/evil.example/x'])('refuses the stripped whitespace in %j', (href) => {
    expect(EndpointPathSchema.safeParse(href).success).toBe(false);
    expect(LinkHrefSchema.safeParse(href).success).toBe(false);
  });

  it.each(['/\n/evil.example/x', '/\r/evil.example/x'])('linkIsSameOrigin refuses %j, which the parser turns into an authority', (href) => {
    expect(new URL(href, base).host).toBe('evil.example');
    expect(linkIsSameOrigin(href, base)).toBe(false);
  });

  it('still admits the paths a service legitimately declares', () => {
    for (const ok of ['/uadp/v1/feed', '/uadp/v1/pages/use-cases/banking', '/', '/%2F%2Fnot-a-host/x']) {
      expect(EndpointPathSchema.safeParse(ok).success, ok).toBe(true);
      expect(LinkHrefSchema.safeParse(ok).success, ok).toBe(true);
      expect(linkIsSameOrigin(ok, base), ok).toBe(true);
    }
    // A link href may carry a query and a fragment; an endpoint may not.
    expect(LinkHrefSchema.safeParse('/uadp/v1/search?q=uadp').success).toBe(true);
    expect(EndpointPathSchema.safeParse('/uadp/v1/search?q=uadp').success).toBe(false);
    expect(linkIsSameOrigin('/uadp/v1/search?q=uadp', base)).toBe(true);
  });
});

describe('NavigationSchema — structural rules', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, endpoint: `/uadp/v1/${id}`, ...extra });

  it('rejects duplicate ids', () => {
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), node('a')] }).success).toBe(false);
  });
  it('rejects a home that is missing or has no endpoint', () => {
    expect(NavigationSchema.safeParse({ home: 'zz', nodes: [node('a')] }).success).toBe(false);
    expect(
      NavigationSchema.safeParse({ home: 'g', nodes: [{ id: 'g', label: 'g' }, node('a', { parent: 'g' })] }).success,
    ).toBe(false);
  });
  it('rejects unknown parents, self-parents and cycles', () => {
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), node('b', { parent: 'zz' })] }).success).toBe(false);
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), node('b', { parent: 'b' })] }).success).toBe(false);
    expect(
      NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), node('b', { parent: 'c' }), node('c', { parent: 'b' })] }).success,
    ).toBe(false);
  });
  it('rejects a node with neither endpoint nor children (a dead leaf)', () => {
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), { id: 'g', label: 'Group' }] }).success).toBe(false);
    expect(
      NavigationSchema.safeParse({ home: 'a', nodes: [node('a'), { id: 'g', label: 'Group' }, node('b', { parent: 'g' })] }).success,
    ).toBe(true);
  });
  it('enforces the depth floor', () => {
    const chain = [node('n1')];
    for (let i = 2; i <= NAVIGATION_FLOOR.depth_max + 1; i++) chain.push(node(`n${i}`, { parent: `n${i - 1}` }));
    expect(NavigationSchema.safeParse({ home: 'n1', nodes: chain }).success).toBe(false);
    expect(NavigationSchema.safeParse({ home: 'n1', nodes: chain.slice(0, -1) }).success).toBe(true);
  });
  it('rejects endpoints with a query or an origin, and unknown keys', () => {
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a', { endpoint: '/x?y=1' })] }).success).toBe(false);
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a', { endpoint: 'https://x/y' })] }).success).toBe(false);
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a', { icon_url: 'https://x/y.png' })] }).success).toBe(false);
  });
});

describe('Base object and response envelope carry navigation and language', () => {
  it('accepts lang, links and node on objects and responses, all optional', () => {
    const obj = { uadp_type: 'uadp:post', id: '1', ts: 1, label: 'x' };
    expect(UadpObjectSchema.safeParse(obj).success).toBe(true);
    expect(UadpObjectSchema.safeParse({ ...obj, lang: 'es', links: [{ rel: 'up', href: '/feed' }] }).success).toBe(true);
    expect(UadpObjectSchema.safeParse({ ...obj, lang: 'spanish' }).success).toBe(false);
    expect(UadpResponseSchema.safeParse({ items: [obj], node: 'index', lang: 'en', links: [] }).success).toBe(true);
    expect(UadpResponseSchema.safeParse({ items: [obj], node: 'Bad Id' }).success).toBe(false);
  });
});


// ---------------------------------------------------------------------------
// The menu — `primary` and `short_label` (§21)
// ---------------------------------------------------------------------------

describe('Menu — reference manifest (§21)', () => {
  /** The site's own menu, read from the component that draws it: the mobile panel lists the same five entries, one anchor per line. */
  const siteMenu = (): { label: string; href: string }[] => {
    const astro = readFileSync(landing('../src/components/Navigation.astro'), 'utf8');
    const panel = astro.slice(astro.indexOf('id="mobile-menu"'));
    // The words come from the English site catalog: the anchors read `{tx.t.<key>}`, links are `lnk("<English path>")`.
    return [...panel.matchAll(/<a href=\{lnk\("([^"]+)"\)\}[^>]*>\s*\{tx\.t\.(\w+)\}\s*<\/a>/g)].map((m) => ({
      href: m[1]!,
      label: (siteEn.navigation.t as Record<string, string>)[m[2]!]!,
    }));
  };

  /**
   * The SHAPE of the site's menu, read from the desktop bar — the one surface
   * where the site draws a difference: four anchors are plain text, and one (Downloads) is
   * drawn as a button (a rounded box with a border or a filled background,
   * `rounded-lg border …`, or `rounded-lg bg-…` with an arbitrary or theme colour such as `bg-accent`). That box is the site's own way of saying "this is the one we want you to
   * press", and it is the ground truth `emphasis` is held to (§22.8).
   */
  const siteShape = (): { label: string; button: boolean }[] => {
    const astro = readFileSync(landing('../src/components/Navigation.astro'), 'utf8');
    const bar = astro.slice(astro.indexOf('<!-- Desktop nav -->'), astro.indexOf('<!-- Mobile hamburger -->'));
    return [...bar.matchAll(/<a\s+href=\{lnk\("[^"]+"\)\}\s+class=(?:"([^"]*)"|\{`([^`]*)`\})\s*>\s*\{tx\.t\.(\w+)\}\s*<\/a>/gs)].map((m) => ({
      label: (siteEn.navigation.t as Record<string, string>)[m[3]!]!,
      button: /\brounded-lg\b/.test(m[1] ?? m[2] ?? '') && /(?:^|\s)(border|bg-(?!transparent\b)[\w[])/.test(m[1] ?? m[2] ?? ''),
    }));
  };

  it('declares the menu the site actually draws: six entries, the site order, the site words', () => {
    const site = siteMenu();
    expect(site.map((e) => e.label)).toEqual(['Developers', 'Features', 'Why Astral', 'UADP', 'Docs', 'Downloads']);

    const menu = primaryMenu(nav());
    expect(menu.declared).toBe(true);
    expect(menu.entries.map((e) => e.label)).toEqual(site.map((e) => e.label));
    // Three of the five are sections of the home page (the web's `/#developers`, `/#features`, `/#download`), not pages.
    expect(menu.entries.map((e) => (e.section ? `${e.node.id}#${e.section.id}` : e.node.id))).toEqual([
      'index#developers',
      'index#features',
      'agentic-browser',
      'uadp',
      'docs',
      'index#downloads',
    ]);
    // Each entry lands where the site's anchor lands.
    menu.entries.forEach((e, i) => {
      const href = site[i]!.href;
      if (e.section) expect(href.startsWith(`${e.node.canonical === '/' ? '' : e.node.canonical}/#`) || href.startsWith(`${e.node.canonical}#`)).toBe(true);
      else expect(href).toBe(e.node.canonical);
    });
  });

  it('marks as the call to action the one entry the site draws as a button, and the rest plain (§22)', () => {
    const shape = siteShape();
    // The desktop bar and the mobile panel are one menu drawn twice.
    expect(shape.map((e) => e.label)).toEqual(siteMenu().map((e) => e.label));
    // The site draws exactly one button, and it is Downloads.
    expect(shape.filter((e) => e.button).map((e) => e.label)).toEqual(['Downloads']);

    const menu = primaryMenu(nav());
    expect(menu.entries.map((e) => e.emphasis)).toEqual(shape.map((e) => (e.button ? 'call_to_action' : 'plain')));
    // The four plain entries declare nothing: `plain` is the rule's default, and the manifest relies on it.
    const declared = nav().primary!;
    expect(declared.filter((p) => p.emphasis !== undefined)).toEqual([{ node: 'index', section: 'downloads', emphasis: 'call_to_action' }]);
  });

  it('every other node stays in the tree and reachable, and is not primary', () => {
    const n = nav();
    const primaryNodes = new Set(n.primary!.map((p) => p.node));
    expect(primaryNodes).toEqual(new Set(['index', 'agentic-browser', 'uadp', 'docs']));
    expect(n.nodes).toHaveLength(13);
    for (const node of n.nodes) expect(node.endpoint !== undefined || nodeChildren(n, node.id).length > 0).toBe(true);
  });

  it('gives every node the word the site itself uses for it, within the floor', () => {
    for (const node of nav().nodes) {
      if (node.short_label === undefined) continue;
      expect(node.short_label.length).toBeLessThanOrEqual(NAVIGATION_FLOOR.short_label_chars_max);
      expect(node.short_label.length).toBeLessThan(node.label.length + 1);
    }
    const byId = new Map(nav().nodes.map((n) => [n.id, n] as const));
    // The footer's words for the pages the top menu does not carry.
    expect(byId.get('manifesto')?.short_label).toBe('Manifesto');
    expect(byId.get('vs/chrome')?.short_label).toBe('vs Chrome');
    expect(byId.get('use-cases/banking')?.short_label).toBe('Banking');
    expect(byId.get('vs')?.short_label).toBe('Compare');
  });

  it('translates the menu through the existing i18n overlay, and the overlay validates', () => {
    const es = I18nOverlayLangSchema.parse(manifest.i18n.es);
    const menu = primaryMenu(nav(), es.navigation as Record<string, NodeTranslation>);
    expect(menu.entries.map((e) => e.label)).toEqual(['Desarrolladores', 'Características', 'Por qué Astral', 'UADP', 'Docs', 'Descargas']);
    // A tab or a breadcrumb for a non-primary node gets the translated short word, never the title.
    const byId = new Map(nav().nodes.map((n) => [n.id, n] as const));
    expect(nodeShortLabel(byId.get('use-cases/banking')!, es.navigation?.['use-cases/banking'])).toBe('Banca');
    expect(nodeShortLabel(byId.get('vs/chrome')!, es.navigation?.['vs/chrome'])).toBe('vs Chrome');
  });

  it('the overlay names only nodes the tree has, which is the manifest-level rule (§19.4)', () => {
    const ids = new Set(nav().nodes.map((n) => n.id));
    const es = I18nOverlayLangSchema.parse(manifest.i18n.es);
    for (const id of Object.keys(es.navigation ?? {})) expect(ids.has(id), id).toBe(true);
    // And the manifest-level refinement agrees, on a manifest reduced to the blocks it checks.
    const reduced = UadpManifestSchema.safeParse({
      provider: 'astral.perseusoft.tech',
      category: 'uadp:informational',
      schema_types: [],
      actions: [],
      endpoints: {},
      auth: { type: 'webauthn', challenge_endpoint: '/x' },
      pagination: { strategy: 'cursor', default_page_size: 20 },
      security_tier: 'standard',
      navigation: manifest.navigation,
      i18n: manifest.i18n,
    });
    expect(reduced.success, JSON.stringify(reduced.success ? null : reduced.error.issues)).toBe(true);
  });
});

describe('NavigationSchema — the menu is references into the tree', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, endpoint: `/uadp/v1/${id}`, ...extra });
  const base = () => [
    node('home', { sections: [{ id: 'features', label: 'Features' }, { id: 'downloads', label: 'Download' }] }),
    node('a', { parent: 'home', short_label: 'A' }),
    node('b', { parent: 'home' }),
    { id: 'group', label: 'Group', parent: 'home' },
    node('group/c', { parent: 'group' }),
  ];
  const withPrimary = (primary: unknown) => NavigationSchema.safeParse({ home: 'home', nodes: base(), primary });

  it('accepts node entries, section entries, a structural node, and the same node under two sections', () => {
    expect(
      withPrimary([{ node: 'home', section: 'features' }, { node: 'a' }, { node: 'group' }, { node: 'home', section: 'downloads' }]).success,
    ).toBe(true);
  });
  it('refuses an entry that names a node the tree does not have', () => {
    const r = withPrimary([{ node: 'zz' }]);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.success ? null : r.error.issues)).toContain('zz is not a node');
  });
  it('refuses a section the node does not declare', () => {
    expect(withPrimary([{ node: 'home', section: 'faq' }]).success).toBe(false);
    expect(withPrimary([{ node: 'a', section: 'features' }]).success).toBe(false);
  });
  it('refuses the same place twice', () => {
    expect(withPrimary([{ node: 'a' }, { node: 'a' }]).success).toBe(false);
    expect(withPrimary([{ node: 'home', section: 'features' }, { node: 'home', section: 'features' }]).success).toBe(false);
  });
  it('refuses an empty selection, a selection past the floor, and an entry with a label, weight or icon of its own', () => {
    expect(withPrimary([]).success).toBe(false);
    const many = Array.from({ length: NAVIGATION_FLOOR.primary_max + 1 }, (_, i) => ({ node: `n${i}` }));
    const nodes = [node('home'), ...many.map((m) => node(m.node, { parent: 'home' }))];
    expect(NavigationSchema.safeParse({ home: 'home', nodes, primary: many }).success).toBe(false);
    expect(NavigationSchema.safeParse({ home: 'home', nodes, primary: many.slice(0, NAVIGATION_FLOOR.primary_max) }).success).toBe(true);
    expect(PrimaryEntrySchema.safeParse({ node: 'a', label: 'A' }).success).toBe(false);
    expect(PrimaryEntrySchema.safeParse({ node: 'a', weight: 1 }).success).toBe(false);
    expect(PrimaryEntrySchema.safeParse({ node: 'a', icon: '/x.svg' }).success).toBe(false);
    expect(PrimaryEntrySchema.safeParse({ node: 'a', $comment: 'why' }).success).toBe(true);
  });
  it('a section id is not a node id', () => {
    expect(SectionIdSchema.safeParse('features').success).toBe(true);
    expect(SectionIdSchema.safeParse('use-cases/banking').success).toBe(false);
  });

  // The call to action (§22): a role, singular, and one press to one place.
  it('accepts one call to action — on a node entry, or on a section entry — and an explicit plain', () => {
    expect(withPrimary([{ node: 'a', emphasis: 'plain' }, { node: 'b', emphasis: 'call_to_action' }]).success).toBe(true);
    expect(withPrimary([{ node: 'b' }, { node: 'home', section: 'downloads', emphasis: 'call_to_action' }]).success).toBe(true);
    expect(withPrimary([{ node: 'a' }, { node: 'b' }]).success).toBe(true);
  });
  it('refuses two calls to action: a menu with two has not chosen, and the client will not choose for it', () => {
    const r = withPrimary([{ node: 'a', emphasis: 'call_to_action' }, { node: 'b', emphasis: 'call_to_action' }]);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.success ? null : r.error.issues)).toContain('at most one call to action; a already is');
    // Two sections of one node are two places, and still only one may be the call to action.
    expect(
      withPrimary([
        { node: 'home', section: 'features', emphasis: 'call_to_action' },
        { node: 'home', section: 'downloads', emphasis: 'call_to_action' },
      ]).success,
    ).toBe(false);
  });
  it('refuses a call to action on a structural node: a heading over several places is not a place', () => {
    const r = withPrimary([{ node: 'group', emphasis: 'call_to_action' }]);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.success ? null : r.error.issues)).toContain('must lead somewhere');
    // As a plain entry the same node is fine — that is how a menu says "Use cases ▾".
    expect(withPrimary([{ node: 'group' }]).success).toBe(true);
  });
  it('refuses anything but the two words: no weight, no rank, no treatment, no boolean', () => {
    for (const bad of ['primary', 'strong', 'button', 'outlined', 'cta', 1, true, '']) {
      expect(PrimaryEntrySchema.safeParse({ node: 'a', emphasis: bad }).success, String(bad)).toBe(false);
    }
    expect(PrimaryEntrySchema.safeParse({ node: 'a', priority: 1 }).success).toBe(false);
    expect(PrimaryEntrySchema.safeParse({ node: 'a', current: true }).success).toBe(false);
  });
  it('caps short_label at the floor, on the node and in the overlay alike', () => {
    const max = NAVIGATION_FLOOR.short_label_chars_max;
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a', { short_label: 'x'.repeat(max) })] }).success).toBe(true);
    expect(NavigationSchema.safeParse({ home: 'a', nodes: [node('a', { short_label: 'x'.repeat(max + 1) })] }).success).toBe(false);
    expect(I18nOverlayLangSchema.safeParse({ navigation: { a: { short_label: 'x'.repeat(max) } } }).success).toBe(true);
    expect(I18nOverlayLangSchema.safeParse({ navigation: { a: { short_label: 'x'.repeat(max + 1) } } }).success).toBe(false);
  });
});

describe('nodeShortLabel and primaryMenu — the resolution the spec fixes', () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: `Title of ${id}`, endpoint: `/uadp/v1/${id}`, ...extra });

  it('field first, then language: short_label stands even untranslated; the title only when there is no short_label at all', () => {
    const withShort = { label: 'What is an Agentic Browser?', short_label: 'Why Astral' };
    const noShort = { label: 'The Agentic Web Manifesto' };
    expect(nodeShortLabel(withShort)).toBe('Why Astral');
    expect(nodeShortLabel(withShort, { label: '¿Qué es un navegador agéntico?' })).toBe('Why Astral');
    expect(nodeShortLabel(withShort, { label: '¿Qué es un navegador agéntico?', short_label: 'Por qué Astral' })).toBe('Por qué Astral');
    expect(nodeShortLabel(noShort)).toBe('The Agentic Web Manifesto');
    expect(nodeShortLabel(noShort, { label: 'El manifiesto de la web agéntica' })).toBe('El manifiesto de la web agéntica');
    expect(nodeShortLabel(noShort, null)).toBe('The Agentic Web Manifesto');
  });

  it('resolves a declared menu in the publisher order, section entries by the section label', () => {
    const nav = NavigationSchema.parse({
      home: 'home',
      nodes: [
        node('home', { sections: [{ id: 'features', label: 'Features' }] }),
        node('a', { parent: 'home', short_label: 'A!' }),
        node('b', { parent: 'home' }),
      ],
      primary: [{ node: 'b' }, { node: 'home', section: 'features' }, { node: 'a' }],
    });
    const menu = primaryMenu(nav);
    expect(menu.declared).toBe(true);
    expect(menu.entries.map((e) => e.label)).toEqual(['Title of b', 'Features', 'A!']);
    expect(menu.entries[1]?.section?.id).toBe('features');
    const es = primaryMenu(nav, { home: { sections: { features: 'Características' } }, a: { short_label: 'Á' } });
    expect(es.entries.map((e) => e.label)).toEqual(['Title of b', 'Características', 'Á']);
  });

  it('derives the menu one way only when none is declared: the direct children of home, in order', () => {
    const nav = NavigationSchema.parse({
      home: 'home',
      nodes: [
        node('home'),
        node('b', { parent: 'home' }),
        { id: 'group', label: 'Group', parent: 'home', short_label: 'G' },
        node('group/c', { parent: 'group' }),
        node('a', { parent: 'home' }),
        node('other-root'),
      ],
    });
    const menu = primaryMenu(nav);
    expect(menu.declared).toBe(false);
    expect(menu.entries.map((e) => e.node.id)).toEqual(['b', 'group', 'a']);
    expect(menu.entries.map((e) => e.label)).toEqual(['Title of b', 'G', 'Title of a']);
    expect(menu.entries.every((e) => e.section === undefined)).toBe(true);
  });
});
