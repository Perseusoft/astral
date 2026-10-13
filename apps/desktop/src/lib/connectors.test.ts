/**
 * The judgements the Conectores menu makes, asserted as arithmetic.
 *
 * Two properties carry most of the weight here, and both are about honesty
 * rather than correctness in the usual sense.
 *
 * **`reached: false` and `services: []` must read differently.**
 * `connector-catalog.test.ts` proves the three states survive parsing; this
 * file carries them through to three *different sentences*, in both languages,
 * and that is the end the user actually sees. "No tienes conectores" and "no he
 * podido alcanzar ninguno" are opposite facts, and `mind.rs:817-830` is the
 * record of what it cost when they shared one representation: a cheerful chat
 * reply to a user whose network had eaten every manifest probe.
 *
 * **No row claims a readiness it has not checked.** A BYOK provider whose
 * keychain check has not resolved, and a UADP service from a payload that
 * carried no `needs_auth`, both come out `unknown` — never `ready`, never
 * `needs-key`. The first would be a green light nobody verified; the second
 * would tell the user to go and do something they may already have done.
 */

import { describe, expect, it } from 'vitest';
import en from '../i18n/en';
import es from '../i18n/es';
import type { EmbedProvider } from '../components/video/embed-providers';
import { BYOK_PROVIDERS } from './byok-providers';
import type { ByokProvider } from './commands';
import {
  CATALOG_COMMAND,
  LEGACY_CATALOG_COMMAND,
  type ConnectorCatalog,
  type ConnectorService,
} from './connector-catalog';
import {
  authAffordance,
  browserRows,
  byokRows,
  catalogIsLegacy,
  catalogVerdict,
  filterRows,
  hostOfBaseUrl,
  minitvRows,
  readinessKey,
  uadpRows,
} from './connectors';
import type { VisitedSite } from '../store/visited-sites';

/* ── Builders ─────────────────────────────────────────────────────── */

function service(fields: Partial<ConnectorService> & { id: string }): ConnectorService {
  return {
    name: fields.id,
    baseUrl: 'https://svc.example.com',
    category: null,
    publisher: null,
    source: 'cosmos',
    needsAuth: false,
    authKind: null,
    endpoints: [],
    endpointCount: 0,
    demoOnly: null,
    ...fields,
  };
}

function catalog(fields: Partial<ConnectorCatalog> = {}): ConnectorCatalog {
  return {
    services: [],
    discoveredAt: null,
    reached: true,
    origin: CATALOG_COMMAND,
    ...fields,
  };
}

function provider(fields: Partial<EmbedProvider> & { slug: string }): EmbedProvider {
  return {
    displayName: fields.slug,
    aspectRatio: 16 / 9,
    liveCapable: false,
    audioOnly: false,
    borrowedPlayerId: false,
    idParts: ['video_id'],
    idPatterns: [],
    ...fields,
  };
}

function site(fields: Partial<VisitedSite> & { host: string }): VisitedSite {
  return {
    url: `https://${fields.host}/`,
    lastOpenedAt: 1,
    visits: 1,
    ...fields,
  };
}

/** Every key a row can point at must exist in both dictionaries. */
function assertTranslated(key: string): void {
  expect(en[key], `en is missing ${key}`).toBeTruthy();
  expect(es[key], `es is missing ${key}`).toBeTruthy();
}

/* ────────────────────────────────────────────────────────────────────
 * The three catalog verdicts
 * ──────────────────────────────────────────────────────────────────── */

describe('an empty catalog and an unreachable one are different facts', () => {
  it('says there is nothing registered when discovery reached the network', () => {
    const verdict = catalogVerdict(catalog({ services: [], reached: true }));
    expect(verdict.kind).toBe('empty');
  });

  it('says Astral reached nothing when it reached nothing', () => {
    const verdict = catalogVerdict(catalog({ services: [], reached: false }));
    expect(verdict.kind).toBe('unreachable');
  });

  it('refuses to pick one when nobody said', () => {
    const verdict = catalogVerdict(catalog({ services: [], reached: null }));
    expect(verdict.kind).toBe('unknown');
  });

  it('has nothing to say when there are rows to draw', () => {
    expect(catalogVerdict(catalog({ services: [service({ id: 'a' })] })).kind).toBe('ok');
  });

  /**
   * The assertion that matters. Three distinct keys is necessary and not
   * sufficient — two keys could hold the same words — so the rendered strings
   * are compared, in both languages.
   */
  it('renders three different sentences, in both languages', () => {
    const keys = (['empty', 'unreachable', 'unknown'] as const).map((kind) => {
      const reached = kind === 'empty' ? true : kind === 'unreachable' ? false : null;
      const verdict = catalogVerdict(catalog({ services: [], reached }));
      expect(verdict.kind).toBe(kind);
      // `ok` has no messageKey; the three above all do.
      if (verdict.kind === 'ok') throw new Error('unreachable');
      return verdict.messageKey;
    });

    expect(new Set(keys).size, 'three states must not share a key').toBe(3);

    for (const [dict, name] of [[en, 'en'], [es, 'es']] as const) {
      const sentences = keys.map((key) => dict[key]);
      for (const [i, sentence] of sentences.entries()) {
        expect(sentence, `${name}.${keys[i]} is missing`).toBeTruthy();
      }
      expect(
        new Set(sentences).size,
        `${name}: the three states must read differently, not just key differently`,
      ).toBe(3);
    }
  });

  /**
   * "No connectors" must not be the words used when Astral reached nothing.
   *
   * Pinned on the English copy because that is the canonical dictionary. The
   * point is not the exact phrasing — it is that the unreachable sentence
   * blames the network and the empty one does not.
   */
  it('the unreachable sentence says Astral could not reach, not that you have none', () => {
    expect(en['connectors.uadp.unreachable']).toMatch(/could not reach/i);
    expect(en['connectors.uadp.empty']).not.toMatch(/could not reach/i);
    expect(es['connectors.uadp.unreachable']).toMatch(/no pudo alcanzar/i);
    expect(es['connectors.uadp.empty']).not.toMatch(/no pudo alcanzar/i);
  });

  it('names the command in the "nobody said" sentence, so it can be grepped', () => {
    const verdict = catalogVerdict(
      catalog({ services: [], reached: null, origin: LEGACY_CATALOG_COMMAND }),
    );
    if (verdict.kind !== 'unknown') throw new Error('expected unknown');
    expect(verdict.params.command).toBe(LEGACY_CATALOG_COMMAND);
    expect(en[verdict.messageKey]).toContain('{command}');
    expect(es[verdict.messageKey]).toContain('{command}');
  });

  it('admits when it is reading the older command', () => {
    expect(catalogIsLegacy(catalog({ origin: LEGACY_CATALOG_COMMAND }))).toBe(true);
    expect(catalogIsLegacy(catalog({ origin: CATALOG_COMMAND }))).toBe(false);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * A. UADP rows
 * ──────────────────────────────────────────────────────────────────── */

describe('UADP rows state what the service needs', () => {
  it('a service that needs no session and said so is ready', () => {
    const [row] = uadpRows(catalog({ services: [service({ id: 'stream', needsAuth: false })] }));
    expect(row.readiness).toBe('ready');
    expect(row.actionKey).toBe('connectors.uadp.action');
    expect(row.blockedKey).toBeUndefined();
  });

  /**
   * The legacy command carries no auth field at all, so this is every row on
   * today's binary. `unknown`, not `ready`: the menu has not checked.
   */
  it('a service whose payload never mentioned auth is not called ready', () => {
    const [row] = uadpRows(catalog({ services: [service({ id: 'stream', needsAuth: null })] }));
    expect(row.readiness).toBe('unknown');
    expect(row.readiness).not.toBe('ready');
    // Still actionable — asking the agent is always allowed, and it will say if
    // it cannot. The row simply does not promise.
    expect(row.actionKey).toBe('connectors.uadp.action');
  });

  /**
   * A row that needs a sign-in Astral cannot start gets **no button**, and a
   * sentence saying so. An enabled control that does nothing is the project's
   * recurring defect; the honest alternative is to say it out loud.
   */
  it('a service that needs a session offers no dead button', () => {
    const [row] = uadpRows(
      catalog({ services: [service({ id: 'bank', needsAuth: true, authKind: 'passkey' })] }),
    );
    expect(row.readiness).toBe('needs-session');
    expect(row.actionKey).toBeNull();
    expect(row.blockedKey).toBe('connectors.uadp.auth.passkey');
    // The one real affordance: see the publisher's own site. Never described
    // as signing in — a UADP service is reached with a signed token, not with
    // a cookie from a webview.
    expect(row.secondaryKey).toBe('connectors.uadp.open_site');
  });

  it('offers no site button when there is no http(s) site to open', () => {
    const [row] = uadpRows(
      catalog({ services: [service({ id: 'bank', needsAuth: true, baseUrl: 'unix:///tmp/s' })] }),
    );
    expect(row.secondaryKey).toBeUndefined();
  });

  /**
   * "A passkey flow is not an API key field." Each declared kind gets its own
   * sentence naming what is missing, because each needs a different thing
   * built.
   */
  it('sends each declared auth kind to its own sentence', () => {
    const kinds = ['passkey', 'webauthn', 'oauth2', 'api_key', 'bearer_token', ''];
    const keys = kinds.map((kind) => authAffordance(kind || null).blockedKey);
    for (const key of keys) assertTranslated(key);
    expect(authAffordance('passkey').blockedKey).toBe('connectors.uadp.auth.passkey');
    expect(authAffordance('webauthn').blockedKey).toBe('connectors.uadp.auth.passkey');
    expect(authAffordance('oauth2').blockedKey).toBe('connectors.uadp.auth.oauth');
    expect(authAffordance('api_key').blockedKey).toBe('connectors.uadp.auth.api_key');
    expect(authAffordance(null).blockedKey).toBe('connectors.uadp.auth.unnamed');
    expect(authAffordance('passkey').blockedKey).not.toBe(
      authAffordance('api_key').blockedKey,
    );
  });

  it('quotes an auth kind it does not recognise rather than bucketing it', () => {
    const { blockedKey, blockedParams } = authAffordance('mtls-client-cert');
    expect(blockedKey).toBe('connectors.uadp.auth.unknown_kind');
    expect(blockedParams?.kind).toBe('mtls-client-cert');
  });

  it('marks a demonstration-only service as demo rather than ready', () => {
    const [row] = uadpRows(
      catalog({ services: [service({ id: 'stream', needsAuth: false, demoOnly: true })] }),
    );
    expect(row.readiness).toBe('demo');
    expect(row.badgeKeys).toContain('connectors.badge.demo');
  });

  /**
   * The regression this merge existed to catch.
   *
   * Measured against the live deployment on 2026-10-13: five of the fifteen
   * services (`echo`, `flame`, `market`, `orbit`, `zinc`) are *both*
   * `needsAuth` and `demoOnly`. While the demo badge was computed inside the
   * `demoOnly` branch, those five hit the `needs-session` early return and
   * silently lost the fact — so the menu offered five connectors without ever
   * saying the router would refuse them with Demo Mode off. `demoOnly` was
   * added to the Rust payload specifically to stop the menu telling the user
   * two contradictory things, and swallowing it here wasted it.
   *
   * The readiness still says `needs-session`, which is deliberate: one dot, one
   * state, and "you are not signed in" is the one that changes what to do next.
   * The badge carries the other fact. Both, not either.
   */
  it('still says demo on a service that needs a session as well', () => {
    const [row] = uadpRows(
      catalog({ services: [service({ id: 'orbit', needsAuth: true, demoOnly: true })] }),
    );
    expect(row.readiness).toBe('needs-session');
    expect(row.badgeKeys).toContain('connectors.badge.demo');
    // And it has not stopped saying the other thing.
    expect(row.actionKey).toBeNull();
    expect(row.blockedKey).toBe('connectors.uadp.auth.unnamed');
  });

  it('never claims a demo service is plain ready, in any readiness branch', () => {
    const rows = uadpRows(
      catalog({
        services: [
          service({ id: 'both', needsAuth: true, demoOnly: true }),
          service({ id: 'demo-only', needsAuth: false, demoOnly: true }),
          service({ id: 'unsaid', needsAuth: null, demoOnly: true }),
        ],
      }),
    );
    for (const row of rows) {
      expect(row.badgeKeys).toContain('connectors.badge.demo');
      expect(row.readiness).not.toBe('ready');
    }
  });

  /**
   * `"none"` is the only `authKind` any manifest in the deployment publishes,
   * and it is the opposite statement from `null`. Bucketing it into
   * `unknown_kind` would tell the user Astral does not recognise a word it
   * recognises — `mind.rs::manifest_auth_kind` lists it among the known five.
   */
  it('treats a declared `none` as a contradiction, not as an unknown word', () => {
    expect(authAffordance('none').blockedKey).toBe('connectors.uadp.auth.declared_none');
    expect(authAffordance('NONE').blockedKey).toBe('connectors.uadp.auth.declared_none');
    assertTranslated('connectors.uadp.auth.declared_none');
    // And it is not confused with "the manifest said nothing".
    expect(authAffordance('none').blockedKey).not.toBe(authAffordance(null).blockedKey);
  });

  /**
   * §17.8: an absent publisher is "unidentified source". Fourteen of fifteen
   * services publish no `provider` block, so a row that leant on `publisher`
   * for its identity would be fourteen unnamed rows. `name` is the identity;
   * `publisher` is an optional extra.
   */
  it('titles a row by name and lets the publisher only add to it', () => {
    const [bare] = uadpRows(
      catalog({ services: [service({ id: 'nova', name: 'Nova', publisher: null })] }),
    );
    expect(bare.name).toBe('Nova');
    expect(bare.publisher).toBeUndefined();

    const [named] = uadpRows(
      catalog({
        services: [
          service({
            id: 'astral',
            name: 'Astral',
            publisher: { name: 'PerseuSoft', domain: 'astral.perseusoft.tech' },
          }),
        ],
      }),
    );
    // The name is still the service's own, not the publisher's.
    expect(named.name).toBe('Astral');
    expect(named.publisher).toEqual({
      name: 'PerseuSoft',
      domain: 'astral.perseusoft.tech',
    });
  });

  it('refuses a half-identity publisher rather than painting an unverified one', () => {
    for (const publisher of [
      { name: 'PerseuSoft' }, // no domain to check it against
      { domain: 'astral.perseusoft.tech' }, // no human name
      {},
      'not a hostname at all',
    ]) {
      const [row] = uadpRows(catalog({ services: [service({ id: 'x', publisher })] }));
      expect(row.publisher).toBeUndefined();
    }
  });

  it('badges where a service came from and whether it can be searched', () => {
    const [cosmos] = uadpRows(catalog({ services: [service({ id: 'a', source: 'cosmos' })] }));
    expect(cosmos.badgeKeys).toContain('connectors.badge.cosmos');

    const [external] = uadpRows(
      catalog({
        services: [
          service({
            id: 'b',
            source: 'external',
            endpoints: [
              { path: '/s', method: 'GET', description: null, supportsSearch: true, authRequired: false },
            ],
          }),
        ],
      }),
    );
    expect(external.badgeKeys).toContain('connectors.badge.external');
    expect(external.badgeKeys).toContain('connectors.badge.searchable');
  });

  it('shows the host and the endpoint count, including a count with no list', () => {
    const [row] = uadpRows(
      catalog({ services: [service({ id: 'a', baseUrl: 'https://www.svc.example.com/x', endpointCount: 6 })] }),
    );
    expect(row.subtitleParams?.host).toBe('svc.example.com');
    expect(row.subtitleParams?.count).toBe('6');
    expect(row.subtitleKey).toBe('connectors.uadp.subtitle');
  });

  it('uses the category subtitle only when there is a category', () => {
    const [withCat] = uadpRows(catalog({ services: [service({ id: 'a', category: 'uadp:media' })] }));
    expect(withCat.subtitleKey).toBe('connectors.uadp.subtitle_category');
    expect(withCat.subtitleParams?.category).toBe('uadp:media');
  });

  it('survives a base URL that is not a URL', () => {
    expect(hostOfBaseUrl('not a url')).toBe('not a url');
    expect(hostOfBaseUrl('https://www.x.example/a')).toBe('x.example');
  });
});

/* ────────────────────────────────────────────────────────────────────
 * B. Mini TV rows
 * ──────────────────────────────────────────────────────────────────── */

describe('Mini TV rows are honest about needing a link', () => {
  /**
   * A provider row has no video in it. `needs-link` is that fact, and it is
   * never `ready` — the id grammar lives in Rust's registry and the link is
   * what carries it.
   */
  it('is never ready, because a provider alone plays nothing', () => {
    for (const row of minitvRows([provider({ slug: 'youtube' }), provider({ slug: 'vimeo' })])) {
      expect(row.readiness).toBe('needs-link');
      expect(row.actionKey).toBe('connectors.minitv.action');
    }
  });

  it('surfaces live, audio-only and the missing time API', () => {
    const [live] = minitvRows([provider({ slug: 'twitch', liveCapable: true, timeApi: 'x' })]);
    expect(live.badgeKeys).toContain('connectors.badge.live');
    expect(live.badgeKeys).not.toContain('connectors.badge.no_time_api');

    const [audio] = minitvRows([provider({ slug: 'soundcloud', audioOnly: true })]);
    expect(audio.badgeKeys).toContain('connectors.badge.audio_only');
  });

  /**
   * Without a time API a pop-out restarts from the beginning. That is an
   * acceptable outcome and an unacceptable surprise, so the row says it before
   * it is pressed.
   */
  it('warns that a pop-out restarts when the provider has no time API', () => {
    const [row] = minitvRows([provider({ slug: 'odysee' })]);
    expect(row.badgeKeys).toContain('connectors.badge.no_time_api');
    expect(en['connectors.badge.no_time_api']).toMatch(/restart/i);
  });

  /**
   * Rust's own words for `borrowed_player_id`: "this provider may stop working
   * without notice, and the UI should be able to say so". It was serialised and
   * unread until this menu; now it is a badge.
   */
  it('warns when the provider is framed through a borrowed player id', () => {
    const [row] = minitvRows([provider({ slug: 'x', borrowedPlayerId: true })]);
    expect(row.badgeKeys).toContain('connectors.badge.borrowed_id');
  });

  /**
   * `archive` is in `WITHHELD` in `crates/prism/src/video.rs` and a Rust test
   * asserts it stays out of the table this reads. There is therefore nothing to
   * filter here — and this test is what notices if it ever arrives, rather than
   * the menu silently offering a provider the embed route 404s.
   */
  it('offers exactly the providers the table carried, and invents none', () => {
    const rows = minitvRows([provider({ slug: 'youtube' }), provider({ slug: 'vimeo' })]);
    expect(rows.map((r) => r.key)).toEqual(['minitv:youtube', 'minitv:vimeo']);
    expect(rows.map((r) => r.key)).not.toContain('minitv:archive');
    expect(minitvRows([])).toEqual([]);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * C. BYOK rows
 * ──────────────────────────────────────────────────────────────────── */

describe('BYOK rows never claim an unchecked key', () => {
  it('is unknown — not needs-key — before the keychain has answered', () => {
    const rows = byokRows(new Map());
    expect(rows).toHaveLength(BYOK_PROVIDERS.length);
    for (const row of rows) {
      expect(row.readiness).toBe('unknown');
      expect(row.readiness).not.toBe('needs-key');
    }
  });

  it('is ready with a key and needs-key without one', () => {
    const map = new Map<ByokProvider, boolean>([
      ['groq', true],
      ['openai', false],
    ]);
    const rows = byokRows(map);
    const groq = rows.find((r) => r.key === 'byok:groq')!;
    const openai = rows.find((r) => r.key === 'byok:openai')!;
    expect(groq.readiness).toBe('ready');
    expect(groq.actionKey).toBe('connectors.byok.action_manage');
    expect(openai.readiness).toBe('needs-key');
    expect(openai.actionKey).toBe('connectors.byok.action_add');
  });

  it('shows every provider the shared table holds, in its order', () => {
    expect(byokRows(new Map()).map((r) => r.key)).toEqual(
      BYOK_PROVIDERS.map((p) => `byok:${p.id}`),
    );
  });

  it('reuses the description keys the settings panel already has', () => {
    for (const row of byokRows(new Map())) assertTranslated(row.subtitleKey);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * D. Browser rows
 * ──────────────────────────────────────────────────────────────────── */

describe('browser rows are the sites that were actually opened', () => {
  it('is ready, because the row exists only because a page loaded', () => {
    const [row] = browserRows([site({ host: 'crunchyroll.com' })]);
    expect(row.readiness).toBe('ready');
    expect(row.name).toBe('crunchyroll.com');
    expect(row.actionKey).toBe('connectors.browser.action');
  });

  it('counts repeat visits without pluralising by hand', () => {
    const [once] = browserRows([site({ host: 'a.com', visits: 1 })]);
    const [many] = browserRows([site({ host: 'b.com', visits: 4 })]);
    expect(once.subtitleKey).toBe('connectors.browser.subtitle_once');
    expect(many.subtitleKey).toBe('connectors.browser.subtitle_many');
    expect(many.subtitleParams?.visits).toBe('4');
  });

  /**
   * The family's explanation has to carry the honesty: Astral has no connector
   * for any brand, it opens the site in its own browser and the user signs in
   * there. If this copy ever stops saying so, the menu starts implying an
   * integration that does not exist.
   */
  it('explains the family as "we open it, you sign in there"', () => {
    expect(en['connectors.browser.body']).toMatch(/own browser/i);
    expect(en['connectors.browser.body']).toMatch(/sign in/i);
    expect(en['connectors.browser.body']).toMatch(/prism/i);
    expect(es['connectors.browser.body']).toMatch(/navegador/i);
    expect(es['connectors.browser.body']).toMatch(/prism/i);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Cross-cutting
 * ──────────────────────────────────────────────────────────────────── */

describe('rows as a whole', () => {
  it('every key a row can point at exists in both dictionaries', () => {
    const rows = [
      ...uadpRows(
        catalog({
          services: [
            service({ id: 'ready' }),
            service({ id: 'auth', needsAuth: true, authKind: 'passkey' }),
            service({ id: 'demo', demoOnly: true }),
            service({ id: 'unknown', needsAuth: null, category: 'uadp:media' }),
          ],
        }),
      ),
      ...minitvRows([
        provider({ slug: 'youtube', liveCapable: true, timeApi: 'youtube-iframe-api' }),
        provider({ slug: 'soundcloud', audioOnly: true, borrowedPlayerId: true }),
      ]),
      ...byokRows(new Map<ByokProvider, boolean>([['groq', true], ['openai', false]])),
      ...browserRows([site({ host: 'a.com' }), site({ host: 'b.com', visits: 3 })]),
    ];
    for (const row of rows) {
      assertTranslated(row.subtitleKey);
      assertTranslated(readinessKey(row.readiness));
      if (row.actionKey) assertTranslated(row.actionKey);
      if (row.blockedKey) assertTranslated(row.blockedKey);
      if (row.secondaryKey) assertTranslated(row.secondaryKey);
      for (const badge of row.badgeKeys) assertTranslated(badge);
    }
  });

  it('has a translated label for every readiness state', () => {
    for (const state of [
      'ready',
      'needs-key',
      'needs-session',
      'needs-link',
      'demo',
      'unknown',
      'unreachable',
    ] as const) {
      assertTranslated(readinessKey(state));
    }
  });

  it('keys are unique across all four families', () => {
    const keys = [
      ...uadpRows(catalog({ services: [service({ id: 'youtube' })] })).map((r) => r.key),
      ...minitvRows([provider({ slug: 'youtube' })]).map((r) => r.key),
      ...byokRows(new Map()).map((r) => r.key),
      ...browserRows([site({ host: 'youtube' })]).map((r) => r.key),
    ];
    // `youtube` deliberately appears as a service, a provider and a site: the
    // family prefix is what keeps them apart, and without it Solid's keyed
    // `<For>` would collapse three rows into one.
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('filters on the brand name and on the slug, and does not guess', () => {
    const rows = minitvRows([provider({ slug: 'youtube', displayName: 'YouTube' })]);
    expect(filterRows(rows, 'YouTube')).toHaveLength(1);
    expect(filterRows(rows, 'youtube')).toHaveLength(1);
    expect(filterRows(rows, '  tube ')).toHaveLength(1);
    expect(filterRows(rows, 'vimeo')).toHaveLength(0);
    expect(filterRows(rows, '')).toHaveLength(1);
  });
});
