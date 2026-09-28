import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  EndpointPathSchema,
  LinkHrefSchema,
  LinkSchema,
  LinksSchema,
  NAVIGATION_FLOOR,
  NavigationSchema,
  NodeIdSchema,
  UadpObjectSchema,
  UadpResponseSchema,
  checkNavigationLanguages,
  linkIsSameOrigin,
  nodeAncestors,
  nodeChildren,
  nodeLanguages,
} from '../src/index';

// The reference implementation: Astral's own manifest and page files must validate as-is.
const landing = (rel: string) => fileURLToPath(new URL(`../../../apps/landing/public/${rel}`, import.meta.url));
const manifest = JSON.parse(readFileSync(landing('.well-known/uadp.json'), 'utf8')) as {
  base_url: string;
  navigation: unknown;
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
    for (const name of ['overview', 'flow', 'features', 'protocol', 'downloads']) {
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
