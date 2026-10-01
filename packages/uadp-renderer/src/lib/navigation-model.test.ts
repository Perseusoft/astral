import { describe, expect, it } from 'vitest';
import { ignoredKeyPath } from '@astral/uadp-core';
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

/**
 * §23, at the surface it was written for. A manifest written against a newer
 * vocabulary used to cost the reader the whole menu — a key, and then a word,
 * each taking the map with it. Nothing below names a key or a word the
 * vocabulary has, so these go on holding for the next addition.
 */
describe('buildServiceMenu — a key or a word this client has never seen', () => {
  const clean = buildServiceMenu({ navigation, i18n, responseLinks, userLanguage: 'es', currentNode: 'index' });

  /** Deep copy with one value set at a path, so the fixtures stay shared. */
  const withAt = <T,>(doc: T, path: (string | number)[], value: unknown): T => {
    const copy = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    let cur: Record<string, unknown> = copy;
    for (const seg of path.slice(0, -1)) cur = cur[seg as string] as Record<string, unknown>;
    cur[path[path.length - 1] as string] = value;
    return copy as T;
  };

  it.each<[string, () => Parameters<typeof buildServiceMenu>[0], string]>([
    [
      'a key on a node',
      () => ({ navigation: withAt(navigation, ['nodes', 2, 'zz_from_a_later_spec'], 'https://evil.example/x'), i18n, responseLinks, userLanguage: 'es', currentNode: 'index' }),
      'navigation.nodes[2].zz_from_a_later_spec',
    ],
    [
      'a key on the block itself',
      () => ({ navigation: withAt(navigation, ['zz_from_a_later_spec'], { css: '* { color: red }' }), i18n, responseLinks, userLanguage: 'es', currentNode: 'index' }),
      'navigation.zz_from_a_later_spec',
    ],
    [
      'a key in the overlay',
      () => ({ navigation, i18n: withAt(i18n, ['es', 'navigation', 'index', 'zz_from_a_later_spec'], 'x'), responseLinks, userLanguage: 'es', currentNode: 'index' }),
      'i18n.es.navigation.index.zz_from_a_later_spec',
    ],
    [
      'a key on a link',
      () => ({ navigation, i18n, responseLinks: withAt(responseLinks, [1, 'zz_from_a_later_spec'], 'x'), userLanguage: 'es', currentNode: 'index' }),
      'links[1].zz_from_a_later_spec',
    ],
    [
      'a word a later spec added to a closed list',
      () => ({ navigation: { ...navigation, primary: [{ node: 'manifesto', emphasis: 'zz_not_in_any_list' }] }, i18n, responseLinks, userLanguage: 'es', currentNode: 'index' }),
      'navigation.primary[0].emphasis: zz_not_in_any_list',
    ],
  ])('keeps the whole menu through %s, and says what it did not read', (_label, input, reported) => {
    const menu = buildServiceMenu(input());
    expect(menu.mapped).toBe(true);
    expect(menu.count).toBe(clean.count);
    expect(flat(menu).map((i) => i.label)).toEqual(flat(clean).map((i) => i.label));
    expect(menu.ignored.map(ignoredKeyPath)).toContain(reported);
  });

  it('says nothing when there was nothing to say', () => {
    expect(clean.ignored).toEqual([]);
  });

  it('a word on an entry leaves the entry, without the role — which is what a client that never knew the role draws', () => {
    const withWord = buildServiceMenu({
      navigation: { ...navigation, primary: [{ node: 'manifesto', emphasis: 'zz_not_in_any_list' }, { node: 'uadp' }] },
      userLanguage: 'en',
    });
    const plain = buildServiceMenu({
      navigation: { ...navigation, primary: [{ node: 'manifesto' }, { node: 'uadp' }] },
      userLanguage: 'en',
    });
    expect(withWord.primary.declared).toBe(true);
    // Entry for entry, the same bar a client reads when the publisher declared
    // no role at all — which is exactly what a client that has never heard of
    // the role is supposed to draw.
    expect(withWord.primary.entries).toEqual(plain.primary.entries);
  });

  it('is still refused when the vocabulary both sides share says the document is wrong', () => {
    // A parent that is not a node. Nothing about a newer spec, and no reading
    // of it that is not the client inventing a tree.
    const menu = buildServiceMenu({ navigation: { ...navigation, home: 'nowhere' }, userLanguage: 'en' });
    expect(menu.mapped).toBe(false);
  });
});

/**
 * The menu, as §21 has it: the publisher's own selection, in the publisher's
 * order, by the word the publisher uses for each place. The fixture is the
 * landing's real `primary` block — two of its five entries are sections of the
 * home page, first and fourth, interleaved with pages — because that shape is
 * the reason `primary` is a list and not a flag.
 */
const menuNavigation = {
  home: 'index',
  primary: [
    { node: 'index', section: 'features' },
    { node: 'agentic-browser' },
    { node: 'uadp' },
    { node: 'index', section: 'downloads' },
    { node: 'playground' },
  ],
  nodes: [
    {
      id: 'index',
      label: 'Astral — The Agentic Browser',
      short_label: 'Astral',
      endpoint: '/uadp/v1/page',
      canonical: '/',
      sections: [
        { id: 'features', label: 'Features' },
        { id: 'downloads', label: 'Download' },
      ],
    },
    {
      id: 'agentic-browser',
      label: 'What is an Agentic Browser?',
      short_label: 'Why Astral',
      endpoint: '/uadp/v1/pages/agentic-browser',
      parent: 'index',
    },
    {
      id: 'uadp',
      label: 'UADP — Universal Agentic Data Protocol',
      short_label: 'UADP',
      endpoint: '/uadp/v1/pages/uadp',
      parent: 'index',
    },
    {
      id: 'playground',
      label: 'Astral Live Playground',
      short_label: 'Playground',
      endpoint: '/uadp/v1/pages/playground',
      parent: 'index',
    },
    {
      id: 'manifesto',
      label: 'The Agentic Web Manifesto',
      short_label: 'Manifesto',
      endpoint: '/uadp/v1/pages/manifesto',
      parent: 'index',
    },
  ],
};

/** The landing's own overlay: it translates what changes and leaves what does not. */
const menuI18n = {
  es: {
    navigation: {
      index: {
        label: 'Astral — El navegador agéntico',
        sections: { features: 'Características', downloads: 'Descargar' },
      },
      'agentic-browser': { label: '¿Qué es un navegador agéntico?', short_label: 'Por qué Astral' },
      uadp: { label: 'UADP — Universal Agentic Data Protocol' },
      playground: { label: 'Playground de Astral' },
    },
  },
};

describe('buildServiceMenu — the publisher’s menu (§21)', () => {
  it('draws the declared entries, in the declared order, by menu word', () => {
    const menu = buildServiceMenu({ navigation: menuNavigation, userLanguage: 'en' });

    expect(menu.primary.declared).toBe(true);
    expect(menu.primary.entries.map((e) => e.label)).toEqual([
      'Features',
      'Why Astral',
      'UADP',
      'Download',
      'Playground',
    ]);
  });

  it('reads the Spanish menu the way §21.2 says: field first, then language', () => {
    const menu = buildServiceMenu({ navigation: menuNavigation, i18n: menuI18n, userLanguage: 'es' });

    // `uadp` and `playground` carry no Spanish short label, and the declared
    // word stands rather than the bar acquiring a sentence in one slot.
    expect(menu.primary.entries.map((e) => e.label)).toEqual([
      'Características',
      'Por qué Astral',
      'UADP',
      'Descargar',
      'Playground',
    ]);
  });

  it('keeps the page title for the tooltip, the question and Astral’s own list', () => {
    const menu = buildServiceMenu({ navigation: menuNavigation, i18n: menuI18n, userLanguage: 'es' });

    const why = menu.primary.entries[1];
    expect(why.label).toBe('Por qué Astral');
    expect(why.title).toBe('¿Qué es un navegador agéntico?');
    // The chrome list is unchanged: it is a list of pages and pages have titles.
    expect(flat(menu).map((i) => i.label)).toContain('¿Qué es un navegador agéntico?');
  });

  it('carries a section entry as its node, focused — same endpoint, same page', () => {
    const menu = buildServiceMenu({ navigation: menuNavigation, i18n: menuI18n, userLanguage: 'es' });
    const [features, , , downloads] = menu.primary.entries;

    expect(features).toMatchObject({
      key: 'index#features',
      node: 'index',
      section: 'features',
      label: 'Características',
      title: 'Astral — El navegador agéntico',
      href: '/uadp/v1/page',
      canonical: '/',
    });
    // Two sections of one node are two entries, both landing on the same place.
    expect(downloads.section).toBe('downloads');
    expect(downloads.href).toBe(features.href);
  });

  it('states the page the reader is on, by its menu word, and does not offer it', () => {
    const menu = buildServiceMenu({
      navigation: menuNavigation,
      userLanguage: 'en',
      currentNode: 'agentic-browser',
    });

    expect(menu.primary.current?.label).toBe('Why Astral');
    expect(menu.primary.current?.title).toBe('What is an Agentic Browser?');
    expect(menu.primary.entries.map((e) => e.node)).not.toContain('agentic-browser');
  });

  it('keeps a section of the current page in the bar — a part of it is not it', () => {
    const menu = buildServiceMenu({
      navigation: menuNavigation,
      userLanguage: 'en',
      currentNode: 'index',
    });

    expect(menu.primary.current?.label).toBe('Astral');
    expect(menu.primary.entries.map((e) => e.key)).toEqual([
      'index#features',
      'agentic-browser',
      'uadp',
      'index#downloads',
      'playground',
    ]);
  });

  it('names where the reader is even when the publisher did not make it primary', () => {
    const menu = buildServiceMenu({
      navigation: menuNavigation,
      userLanguage: 'en',
      currentNode: 'manifesto',
    });

    expect(menu.primary.current?.label).toBe('Manifesto');
    expect(menu.primary.entries).toHaveLength(5);
  });

  it('derives the children of home, and says it is a derivation', () => {
    const menu = buildServiceMenu({ navigation, userLanguage: 'en' });

    expect(menu.primary.declared).toBe(false);
    // Declaration order, structural nodes included — they are menu entries the
    // way "Use cases ▾" is one, and the tree walk is what refuses to fetch them.
    expect(menu.primary.entries.map((e) => e.node)).toEqual([
      'manifesto',
      'uadp',
      'use-cases',
      'vs',
    ]);
  });

  it('falls back to the pointers when there is no map, and says that too', () => {
    const menu = buildServiceMenu({ navigation: undefined, responseLinks, userLanguage: 'en' });

    expect(menu.primary.declared).toBe(false);
    expect(menu.primary.entries.map((e) => e.node)).toEqual(['manifesto', 'playground']);
  });

  it('never invents a menu word by cutting a title down (§21.2)', () => {
    const untitled = {
      home: 'index',
      primary: [{ node: 'banking' }],
      nodes: [
        { id: 'index', label: 'Home', endpoint: '/x' },
        {
          id: 'banking',
          label: 'Agentic Banking — Your Finances, One Conversation Away',
          endpoint: '/b',
          parent: 'index',
        },
      ],
    };
    const menu = buildServiceMenu({ navigation: untitled, userLanguage: 'en' });

    expect(menu.primary.entries[0].label).toBe(
      'Agentic Banking — Your Finances, One Conversation Away',
    );
    expect(menu.primary.entries[0].title).toBeUndefined();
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
