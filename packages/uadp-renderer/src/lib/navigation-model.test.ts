import { describe, expect, it } from 'vitest';
import { buildServiceMenu, objectLinks } from './navigation-model';

/**
 * The fixtures are cut down from the real thing —
 * `apps/landing/public/.well-known/uadp.json` — and keep its exact shape: a
 * home node with an endpoint, four leaf children, two structural children with
 * three children each, and an `i18n.es` overlay that translates the labels and
 * nothing else.
 */
const navigation = {
  $comment: 'trimmed from the Astral landing manifest',
  home: 'index',
  nodes: [
    { id: 'index', label: 'Astral — The Agentic Browser', endpoint: '/uadp/v1/page', canonical: '/' },
    { id: 'manifesto', label: 'The Agentic Web Manifesto', endpoint: '/uadp/v1/pages/manifesto', parent: 'index' },
    { id: 'uadp', label: 'UADP — Universal Agentic Data Protocol', endpoint: '/uadp/v1/pages/uadp', parent: 'index' },
    { id: 'use-cases', label: 'Use cases', description: 'What the agent does per service kind.', parent: 'index' },
    { id: 'use-cases/banking', label: 'Agentic Banking', endpoint: '/uadp/v1/pages/use-cases/banking', parent: 'use-cases' },
    { id: 'use-cases/email', label: 'AI Agent for Email', endpoint: '/uadp/v1/pages/use-cases/email', parent: 'use-cases' },
    { id: 'vs', label: 'Comparisons', parent: 'index' },
    { id: 'vs/chrome', label: 'Astral vs Chrome', endpoint: '/uadp/v1/pages/vs/chrome', parent: 'vs' },
  ],
};

const i18n = {
  $comment: 'only strings a user reads',
  es: {
    navigation: {
      index: { label: 'Astral — El navegador agéntico' },
      manifesto: { label: 'El manifiesto de la web agéntica' },
      'use-cases': { label: 'Casos de uso' },
      'use-cases/banking': { label: 'Banca agéntica' },
    },
  },
};

/** The real envelope of `/uadp/v1/page`, trimmed. */
const responseLinks = [
  { rel: 'canonical', href: 'https://astral.perseusoft.tech/' },
  { rel: 'collection', node: 'manifesto', href: '/uadp/v1/pages/manifesto', label: 'The Agentic Web Manifesto' },
  { rel: 'collection', node: 'playground', href: '/uadp/v1/pages/playground', label: 'Astral Live Playground' },
];

const flat = (menu: ReturnType<typeof buildServiceMenu>) => menu.groups.flatMap((g) => g.items);

describe('buildServiceMenu — the manifest map', () => {
  it('turns the tree into groups in the service’s own declaration order', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'en', currentNode: 'index' });

    expect(menu.mapped).toBe(true);
    expect(menu.groups.map((g) => g.label)).toEqual([null, 'Use cases', 'Comparisons']);
    expect(menu.groups[0].items.map((i) => i.node)).toEqual(['manifesto', 'uadp']);
    expect(menu.groups[1].items.map((i) => i.node)).toEqual(['use-cases/banking', 'use-cases/email']);
    expect(menu.count).toBe(5);
  });

  it('names the node the panel is on and does not offer it as somewhere to go', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'en', currentNode: 'manifesto' });

    expect(menu.current?.node).toBe('manifesto');
    expect(flat(menu).map((i) => i.node)).not.toContain('manifesto');
    // Home is not where the user is, so it becomes a destination again.
    expect(flat(menu)[0].node).toBe('index');
  });

  it('never offers a structural node — it has no endpoint to fetch', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'en' });
    expect(flat(menu).map((i) => i.node)).not.toContain('use-cases');
    expect(menu.groups.map((g) => g.label)).toContain('Use cases');
  });

  it('carries the endpoint and the canonical page through untouched', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'en', currentNode: 'manifesto' });
    const home = flat(menu).find((i) => i.node === 'index');
    expect(home?.href).toBe('/uadp/v1/page');
    expect(home?.canonical).toBe('/');
  });
});

describe('buildServiceMenu — language', () => {
  it('uses the i18n overlay for the user’s language', () => {
    const menu = buildServiceMenu({ navigation, i18n, userLanguage: 'es', currentNode: 'index' });
    expect(flat(menu).find((i) => i.node === 'manifesto')?.label).toBe('El manifiesto de la web agéntica');
    expect(menu.groups.find((g) => g.items.some((i) => i.node === 'use-cases/banking'))?.label).toBe('Casos de uso');
  });

  it('leaves an untranslated node in the service’s own words rather than blanking it', () => {
    const menu = buildServiceMenu({ navigation, i18n, userLanguage: 'es', currentNode: 'index' });
    expect(flat(menu).find((i) => i.node === 'uadp')?.label).toBe('UADP — Universal Agentic Data Protocol');
  });

  it('marks a node the user cannot read, and says what it is in', () => {
    const menu = buildServiceMenu({
      navigation,
      contentLanguages: ['en'],
      userLanguage: 'es',
      currentNode: 'index',
    });
    const manifesto = flat(menu).find((i) => i.node === 'manifesto');
    expect(manifesto?.readable).toBe(false);
    expect(manifesto?.servedLanguage).toBe('en');
  });

  it('honours a per-node language list over the service’s', () => {
    const withSpanish = {
      ...navigation,
      nodes: navigation.nodes.map((n) =>
        n.id === 'manifesto' ? { ...n, languages: ['en', 'es'] } : n,
      ),
    };
    const menu = buildServiceMenu({
      navigation: withSpanish,
      contentLanguages: ['en'],
      userLanguage: 'es',
      currentNode: 'index',
    });
    expect(flat(menu).find((i) => i.node === 'manifesto')?.readable).toBe(true);
    expect(flat(menu).find((i) => i.node === 'uadp')?.readable).toBe(false);
  });

  it('claims nothing when no language was declared anywhere', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'es', currentNode: 'index' });
    for (const item of flat(menu)) {
      expect(item.readable).toBe(true);
      expect(item.languages).toEqual([]);
    }
  });

  it('matches es-MX against a service that declares es', () => {
    const menu = buildServiceMenu({
      navigation,
      contentLanguages: ['es'],
      userLanguage: 'es-MX',
      currentNode: 'index',
    });
    expect(flat(menu).every((i) => i.readable)).toBe(true);
  });
});

describe('buildServiceMenu — links, when there is no map', () => {
  it('builds a menu from the response envelope alone', () => {
    const menu = buildServiceMenu({ responseLinks, userLanguage: 'en', currentNode: 'index' });
    expect(menu.mapped).toBe(false);
    expect(flat(menu).map((i) => i.node)).toEqual(['manifesto', 'playground']);
  });

  it('ignores relations that are about one object, not a collection', () => {
    const menu = buildServiceMenu({ responseLinks, userLanguage: 'en' });
    expect(flat(menu).some((i) => i.rel === 'canonical')).toBe(false);
  });

  it('merges item links and de-duplicates by node', () => {
    const menu = buildServiceMenu({
      responseLinks,
      itemLinks: [
        [{ rel: 'collection', node: 'manifesto', href: '/uadp/v1/pages/manifesto' }],
        [{ rel: 'collection', node: 'vs/dia', href: '/uadp/v1/pages/vs/dia', label: 'Astral vs Dia' }],
      ],
      userLanguage: 'en',
    });
    expect(flat(menu).map((i) => i.node)).toEqual(['manifesto', 'playground', 'vs/dia']);
  });

  it('keeps the good links when one entry is malformed', () => {
    const menu = buildServiceMenu({
      responseLinks: [
        { rel: 'nonsense', href: '/x' },
        { rel: 'collection', node: 'uadp', href: '/uadp/v1/pages/uadp' },
      ],
      userLanguage: 'en',
    });
    expect(flat(menu).map((i) => i.node)).toEqual(['uadp']);
  });

  it('labels a link that carried none from its node id', () => {
    const menu = buildServiceMenu({
      responseLinks: [{ rel: 'collection', node: 'use-cases/banking', href: '/x' }],
      userLanguage: 'en',
    });
    expect(flat(menu)[0].label).toBe('Banking');
  });

  it('does not let an `up` link duplicate the home node under its slug', () => {
    // Every object on the Astral landing carries `{rel: up, node: index}` with
    // no label. Before home was marked placed, that produced a second row for
    // the same page called "Index" — and it was the one "you are here" found.
    const menu = buildServiceMenu({
      navigation,
      itemLinks: [[{ rel: 'up', node: 'index', href: '/uadp/v1/page' }]],
      userLanguage: 'en',
      currentNode: 'index',
    });
    expect(flat(menu).filter((i) => i.node === 'index')).toHaveLength(0);
    expect(menu.current?.label).toBe('Astral — The Agentic Browser');
    expect(menu.current?.from).toBe('navigation');
  });

  it('describes the current node from the map, not from a link', () => {
    const menu = buildServiceMenu({
      navigation,
      responseLinks: [{ rel: 'collection', node: 'manifesto', href: '/x' }],
      userLanguage: 'en',
      currentNode: 'manifesto',
    });
    expect(menu.current?.label).toBe('The Agentic Web Manifesto');
    expect(menu.current?.href).toBe('/uadp/v1/pages/manifesto');
  });

  it('adds a linked place the map does not mention', () => {
    const menu = buildServiceMenu({ navigation, responseLinks, userLanguage: 'en', currentNode: 'index' });
    expect(menu.mapped).toBe(true);
    const playground = flat(menu).find((i) => i.node === 'playground');
    expect(playground?.from).toBe('links');
    // …and does not duplicate one it does.
    expect(flat(menu).filter((i) => i.node === 'manifesto')).toHaveLength(1);
  });
});

describe('buildServiceMenu — refusals', () => {
  it('is empty when the service published nothing', () => {
    expect(buildServiceMenu({ userLanguage: 'en' })).toMatchObject({ count: 0, groups: [], current: null });
  });

  it('falls back to links when the map does not parse', () => {
    const broken = { home: 'nowhere', nodes: [{ id: 'index', label: 'Index', endpoint: '/x' }] };
    const menu = buildServiceMenu({ navigation: broken, responseLinks, userLanguage: 'en' });
    expect(menu.mapped).toBe(false);
    expect(menu.count).toBe(2);
  });

  it('refuses a cyclic map rather than rendering half of it', () => {
    const cyclic = {
      home: 'a',
      nodes: [
        { id: 'a', label: 'A', endpoint: '/a', parent: 'b' },
        { id: 'b', label: 'B', endpoint: '/b', parent: 'a' },
      ],
    };
    expect(buildServiceMenu({ navigation: cyclic, userLanguage: 'en' }).mapped).toBe(false);
  });
});

describe('objectLinks', () => {
  const links = [
    { rel: 'up', node: 'manifesto', href: '/uadp/v1/pages/manifesto' },
    { rel: 'canonical', href: 'https://astral.perseusoft.tech/manifesto' },
    { rel: 'related', node: 'uadp', href: '/uadp/v1/pages/uadp', label: 'UADP protocol spec' },
    { rel: 'related', node: 'playground', href: '/uadp/v1/pages/playground', label: 'Playground' },
  ];

  it('keeps the relations that are about this object, in a fixed order', () => {
    expect(objectLinks(links, 'en').map((l) => l.label)).toEqual([
      'UADP protocol spec',
      'Playground',
      'https://astral.perseusoft.tech/manifesto',
    ]);
  });

  it('leaves `up` to the menu so one place is not offered twice', () => {
    expect(objectLinks(links, 'en').some((l) => l.rel === 'up')).toBe(false);
  });

  it('marks the canonical page as leaving Astral', () => {
    const canonical = objectLinks(links, 'en').find((l) => l.rel === 'canonical');
    expect(canonical?.external).toBe(true);
    expect(objectLinks(links, 'en').find((l) => l.rel === 'related')?.external).toBe(false);
  });

  it('says which language an alternate is in', () => {
    const alt = objectLinks([{ rel: 'alternate', href: '/es/x', hreflang: 'es' }], 'en');
    expect(alt[0].languages).toEqual(['es']);
    expect(alt[0].readable).toBe(false);
  });

  it('drops an alternate that does not say which language it is', () => {
    expect(objectLinks([{ rel: 'alternate', href: '/x' }], 'en')).toEqual([]);
  });

  it('is empty for an object with no links', () => {
    expect(objectLinks(undefined, 'en')).toEqual([]);
  });
});
