/**
 * The judgements this menu makes, asserted as arithmetic.
 *
 * Three properties carry most of the weight, and all three are about honesty
 * rather than correctness in the usual sense.
 *
 * **A row must say how it plays.** Six of the eight streaming services are
 * "Astral opens the site and you sign in there" and two are the Mini TV, which
 * Astral frames itself. Both are real; they are not the same capability, and a
 * row that leaves them indistinguishable is a row claiming an integration that
 * does not exist. That was the user's whole complaint about the first version
 * of this menu, so `playKey` is asserted present and asserted *distinct*, in
 * both languages.
 *
 * **A session must not be claimed on the strength of stored data.** Visiting a
 * site once without signing in leaves WebKit data records, so `hasData` proves
 * presence and nothing more. `signedIn: null` therefore renders as its own
 * sentence and never as either of its neighbours — see `site-sessions.test.ts`
 * for the parsing half of the same rule.
 *
 * **`reached: false` and `services: []` must read differently.**
 * `connector-catalog.test.ts` proves the three states survive parsing; this
 * file carries them through to three *different sentences*, in both languages,
 * and that is the end the user actually sees. "No tienes conectores" and "no he
 * podido alcanzar ninguno" are opposite facts, and `mind.rs:817-830` is the
 * record of what it cost when they shared one representation: a cheerful chat
 * reply to a user whose network had eaten every manifest probe.
 *
 * Underneath all three: **no row claims a readiness it has not checked.** A
 * streaming row whose Mini TV slug cannot be confirmed because the video
 * registry has not answered, and a UADP service from a payload that carried no
 * `needs_auth`, both come out `unknown` — never `ready`.
 */

import { describe, expect, it } from 'vitest';
import en from '../i18n/en';
import es from '../i18n/es';
import type { EmbedProvider } from '../components/video/embed-providers';
import {
  CATALOG_COMMAND,
  LEGACY_CATALOG_COMMAND,
  type ConnectorCatalog,
  type ConnectorService,
} from './connector-catalog';
import {
  authAffordance,
  browserRows,
  catalogIsLegacy,
  catalogVerdict,
  filterRows,
  hostOfBaseUrl,
  minitvRows,
  readinessKey,
  streamingRows,
  uadpRows,
} from './connectors';
import {
  parseSessionProbeReport,
  sessionKey,
  type SiteSessionReport,
} from './site-sessions';
import { STREAMING_SERVICES } from './streaming-services';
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

/**
 * A stand-in for the registry Rust answers with, covering every slug the
 * streaming table claims plus one it does not.
 *
 * Built here rather than imported, because these tests are about what
 * `streamingRows` does with a registry — including a registry that has dropped
 * a slug, which no real table would ever be.
 */
const TABLE: readonly EmbedProvider[] = [
  provider({ slug: 'youtube', liveCapable: true, timeApi: 'youtube-iframe-api' }),
  provider({ slug: 'twitch', liveCapable: true }),
  provider({ slug: 'twitch_vod' }),
  provider({ slug: 'vimeo', timeApi: 'vimeo-player-js' }),
];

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
 * C. Streaming rows — how it plays, and whether there is a session
 * ──────────────────────────────────────────────────────────────────── */

describe('a streaming row says how it plays only where that differs per row', () => {
  /**
   * The honesty constraint, relocated rather than dropped. Six of the eight are
   * "Astral opens the site and you sign in there" — a real capability, and not
   * the same thing as the Mini TV. A menu that leaves them indistinguishable is
   * claiming an integration Astral has not built.
   *
   * It used to be said on every row, which produced six identical paragraphs
   * stacked under a family paragraph saying the same thing: four lines per row,
   * with the session state (the one line that differs) at the bottom of each.
   * So it is said once, at family level, and these two assertions are what keep
   * that from quietly becoming "said nowhere".
   */
  it('says the browser-panel sentence once, at family level, in both languages', () => {
    assertTranslated('connectors.streaming.body');
    expect(en['connectors.streaming.body']).toMatch(/full site/i);
    expect(en['connectors.streaming.body']).toMatch(/own account/i);
    expect(en['connectors.streaming.body']).toMatch(/not the same thing as a Mini TV/i);
    expect(es['connectors.streaming.body']).toMatch(/sitio completo/i);
    expect(es['connectors.streaming.body']).toMatch(/no lo mismo que una Mini TV/i);
  });

  /**
   * The paragraph says the row opens **inside Astral**, in both languages.
   *
   * It said "as its own Astral window" before, and that was accurate right up
   * to the moment the window opened and the user said *"uff casi solo que lo
   * abrio en una nueva venta tiene que abrirse como componente de astral no
   * abrir unannueva ventana"*. Right contents, wrong container. So the family
   * paragraph has to name the container the primary press now produces — a
   * paragraph promising a window over a button that mounts a surface would
   * reproduce the complaint in prose while the button did the right thing,
   * which is the exact failure this test caught the first time round.
   */
  it('tells the user the row opens inside Astral, in both languages', () => {
    expect(en['connectors.streaming.body']).toMatch(/inside Astral/i);
    expect(en['connectors.streaming.body']).toMatch(/no URL bar/i);
    expect(es['connectors.streaming.body']).toMatch(/dentro de Astral/i);
    expect(es['connectors.streaming.body']).toMatch(/sin barra de direcciones/i);
    // The separate window is still named, as the second offer it now is.
    expect(en['connectors.streaming.body']).toMatch(/window of its own/i);
    expect(es['connectors.streaming.body']).toMatch(/ventana propia/i);
    // The browser panel is still named, and still named *as the browser*.
    expect(en['connectors.streaming.body']).toMatch(/browser panel/i);
    expect(es['connectors.streaming.body']).toMatch(/panel de navegador/i);
  });

  /**
   * Nothing has ever mounted.
   *
   * `streaming_app_mount` is compiled and unit-tested on the Rust side and this
   * wiring is its first caller, so the paragraph must not imply otherwise. Same
   * discipline as the "nothing here has been tested playing behind a login"
   * clause, applied to the thing that is one step less proven than that — and
   * the clause now has to be about the *surface*, not the window, because the
   * window has since been watched opening.
   */
  it('does not claim the mounted surface has ever been seen working', () => {
    for (const dict of [en, es] as const) {
      const body = dict['connectors.streaming.body'];
      for (const claim of [/works/i, /funciona/i, /probada/i, /tested and/i]) {
        expect(body, `the family paragraph claims ${claim}`).not.toMatch(claim);
      }
    }
    expect(en['connectors.streaming.body']).toMatch(/not been watched opening/i);
    expect(es['connectors.streaming.body']).toMatch(/no se ha visto abrirse/i);
  });

  /** And no row repeats it. The six browser rows carry no play sentence at all. */
  it('leaves the six browser rows with no play sentence of their own', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    expect(rows).toHaveLength(STREAMING_SERVICES.length);
    const quiet = rows.filter((r) => !r.playKey);
    expect(quiet).toHaveLength(6);
    expect(quiet.map((r) => r.key)).not.toContain('streaming:youtube');
    expect(quiet.map((r) => r.key)).not.toContain('streaming:twitch');
    // The sentence itself is gone from both dictionaries: a key nobody renders
    // is a key that drifts out of sync with the family paragraph that replaced
    // it.
    expect(en).not.toHaveProperty('connectors.streaming.play.browser');
    expect(es).not.toHaveProperty('connectors.streaming.play.browser');
    expect(en).not.toHaveProperty('connectors.streaming.play.browser_fallback');
    expect(es).not.toHaveProperty('connectors.streaming.play.browser_fallback');
  });

  /** Only the Mini TV rows speak, and what they say is about the Mini TV. */
  it('gives a play sentence to exactly the rows whose playback is unusual', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const speaking = rows.filter((r) => r.playKey);
    expect(speaking.map((r) => r.key)).toEqual(['streaming:youtube', 'streaming:twitch']);
    for (const row of speaking) {
      assertTranslated(row.playKey!);
      expect(en[row.playKey! as keyof typeof en]).toMatch(/Mini TV/);
      expect(es[row.playKey! as keyof typeof es]).toMatch(/Mini TV/);
    }
  });

  it('mounts six inside Astral and frames the registry two', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const framed = rows.filter((r) => r.readiness === 'needs-link');
    const mounted = rows.filter((r) => r.actionKey === 'connectors.streaming.action_mounted');
    expect(framed.map((r) => r.key)).toEqual(['streaming:youtube', 'streaming:twitch']);
    expect(mounted).toHaveLength(6);
  });

  /**
   * The mounted surface is on **every** row, and the primary on all but two.
   *
   * This is the assertion that would have caught the shape of both complaints:
   * first a row whose only offer was a browser panel, then a row whose primary
   * was a separate window. Every one of the eight must have a route to
   * `streaming_app_mount`, through `actionKey` on the six and through
   * `mountKey` on the two whose primary is the finished Mini TV.
   */
  it('offers the mounted surface on all eight, as primary on six', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const MOUNT = 'connectors.streaming.action_mounted';
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(
        row.actionKey === MOUNT || row.mountKey === MOUNT,
        `${row.key} offers no way to open inside Astral`,
      ).toBe(true);
    }
    expect(rows.filter((r) => r.actionKey === MOUNT)).toHaveLength(6);
    expect(rows.filter((r) => r.mountKey === MOUNT).map((r) => r.key)).toEqual([
      'streaming:youtube',
      'streaming:twitch',
    ]);
    assertTranslated(MOUNT);
  });

  /**
   * `mountKey` is set exactly when the primary is something else.
   *
   * The component routes the primary press by `readiness` alone — `needs-link`
   * opens the paste field, everything else mounts the surface — so if a row
   * ever carried both, the user would be shown the same action twice, and if a
   * `needs-link` row ever lost `mountKey` it would lose the mounted surface
   * entirely with nothing failing.
   */
  it('never offers the mounted surface twice on one row, nor zero times', () => {
    for (const providers of [TABLE, null, TABLE.filter((p) => !p.slug.startsWith('twitch'))]) {
      for (const row of streamingRows(STREAMING_SERVICES, providers, null)) {
        const primaryIsMount = row.actionKey === 'connectors.streaming.action_mounted';
        expect(
          row.mountKey !== undefined,
          `${row.key}: mountKey must be set exactly when the primary is not the mounted surface`,
        ).toBe(!primaryIsMount);
        expect(row.mountKey !== undefined).toBe(row.readiness === 'needs-link');
      }
    }
  });

  /**
   * The separate window survives the demotion, on every row and as nobody's
   * primary.
   *
   * It is the only one of the two containers that has been **measured** opening
   * — `mediaTypesRequiringUserAction=0 elementFullscreen=true
   * popupsWithoutGesture=true defaultDataStore=true`, on Netflix and
   * Crunchyroll — so losing it to make a point about primacy would trade
   * measured ground for a rearrangement. `appKey` is therefore unconditional
   * now, which is a different invariant from `mountKey`'s and is asserted as
   * one rather than left to be inferred.
   */
  it('keeps the separate window on all eight and as nobody primary', () => {
    const APP = 'connectors.streaming.action_app';
    for (const providers of [TABLE, null, TABLE.filter((p) => !p.slug.startsWith('twitch'))]) {
      const rows = streamingRows(STREAMING_SERVICES, providers, null);
      expect(rows).toHaveLength(8);
      for (const row of rows) {
        expect(row.appKey, `${row.key} lost the separate window`).toBe(APP);
        expect(row.actionKey, `${row.key} made the separate window its primary`).not.toBe(APP);
      }
    }
    assertTranslated(APP);
  });

  /**
   * The two labels are the same webview in two containers, so the labels have
   * to be about the container — in both languages, because the user may be
   * running either and will press one of them within seconds of reading it.
   *
   * "Open as app" was the old `action_app`, and it is exactly the word that
   * cannot be kept: it was true of the window and is now true of the surface,
   * so re-using it would leave the two indistinguishable at the moment the
   * distinction became the whole point.
   */
  it('names the container in each label, in both languages', () => {
    const MOUNT = 'connectors.streaming.action_mounted';
    const APP = 'connectors.streaming.action_app';
    expect(en[MOUNT]).toMatch(/inside Astral/i);
    expect(es[MOUNT]).toMatch(/dentro de Astral/i);
    expect(en[APP]).toMatch(/window/i);
    expect(es[APP]).toMatch(/ventana/i);
    // Neither may read as the browser panel, which is a third container.
    expect(en[MOUNT]).not.toMatch(/browser/i);
    expect(es[MOUNT]).not.toMatch(/navegador/i);
    expect(en[APP]).not.toMatch(/browser/i);
    expect(es[APP]).not.toMatch(/navegador/i);
    // And the ambiguous old wording is gone from both dictionaries, so it
    // cannot drift back onto one of the two buttons.
    for (const dict of [en, es] as const) {
      for (const key of Object.keys(dict)) {
        if (!key.startsWith('connectors.streaming.action')) continue;
        expect(dict[key as keyof typeof dict], `${key} still says "as app"`).not.toMatch(
          /\bas an? app\b|\bcomo app\b/i,
        );
      }
    }
  });

  /**
   * The browser panel survives, demoted, and its label says "browser".
   *
   * Keeping it is only defensible if the row cannot be misread the way the
   * first version was: the user was handed a browser and had asked for an app.
   * So the secondary's own words have to carry the distinction, in both
   * languages, rather than relying on the family paragraph above it.
   */
  it('keeps the browser panel as a secondary that names itself the browser', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const KEY = 'connectors.streaming.open_site_browser';
    for (const row of rows) expect(row.secondaryKey).toBe(KEY);
    assertTranslated(KEY);
    expect(en[KEY]).toMatch(/browser/i);
    expect(es[KEY]).toMatch(/navegador/i);
    // And the app action must not be confusable with it.
    expect(en['connectors.streaming.action_app']).not.toMatch(/browser/i);
    expect(es['connectors.streaming.action_app']).not.toMatch(/navegador/i);
  });

  /**
   * The old labels are gone from both dictionaries.
   *
   * `action_open` ("Open the site") is the exact word that made the user read
   * the feature as a web page, and a key nobody renders is a key that drifts.
   * Same precedent as `play.browser` above.
   */
  it('has retired the label that promised a site', () => {
    expect(en).not.toHaveProperty('connectors.streaming.action_open');
    expect(es).not.toHaveProperty('connectors.streaming.action_open');
    expect(en).not.toHaveProperty('connectors.streaming.open_site');
    expect(es).not.toHaveProperty('connectors.streaming.open_site');
  });

  /**
   * A Mini TV row is never `ready`: Rust's registry owns the id grammar and a
   * provider with no video id has nothing to frame. It gets a link field, and
   * a secondary that opens the full site — which is a real route to a channel
   * page, a login or a subscription, none of which the Mini TV can show.
   */
  it('offers the link field and keeps the full site as a second way in', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const youtube = rows.find((r) => r.key === 'streaming:youtube')!;
    expect(youtube.readiness).toBe('needs-link');
    expect(youtube.actionKey).toBe('connectors.streaming.action_minitv');
    expect(youtube.secondaryKey).toBe('connectors.streaming.open_site_browser');
    // The mounted surface and the separate window both joined the row without
    // taking the primary off the Mini TV, which is the only route that keeps
    // the playhead on pop-out.
    expect(youtube.mountKey).toBe('connectors.streaming.action_mounted');
    expect(youtube.appKey).toBe('connectors.streaming.action_app');
  });

  /**
   * YouTube's Mini TV path is finished, tested, and the only one that keeps the
   * playhead when the player is popped out. The app window was added beside it,
   * never over it — so the primary, the `needs-link` state that opens the paste
   * field, and the sentence describing it all have to survive this change.
   */
  it('leaves the Mini TV as what YouTube and Twitch do when pressed', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    for (const key of ['streaming:youtube', 'streaming:twitch']) {
      const row = rows.find((r) => r.key === key)!;
      expect(row.actionKey, `${key} lost the Mini TV as its primary`).toBe(
        'connectors.streaming.action_minitv',
      );
      expect(row.readiness, `${key} lost the paste-a-link state`).toBe('needs-link');
      expect(row.playKey, `${key} stopped saying it plays in the Mini TV`).toMatch(/minitv/);
    }
  });

  it('carries the registry badges rather than a second opinion', () => {
    const rows = streamingRows(STREAMING_SERVICES, TABLE, null);
    const youtube = rows.find((r) => r.key === 'streaming:youtube')!;
    const twitch = rows.find((r) => r.key === 'streaming:twitch')!;
    // YouTube has a time API in `video.rs`; Twitch does not.
    expect(youtube.badgeKeys).toContain('connectors.badge.live');
    expect(youtube.badgeKeys).not.toContain('connectors.badge.no_time_api');
    expect(youtube.playKey).toBe('connectors.streaming.play.minitv_keeps_time');
    expect(twitch.badgeKeys).toContain('connectors.badge.no_time_api');
    expect(twitch.playKey).toBe('connectors.streaming.play.minitv_restarts');
  });

  /**
   * The registry has not answered. The row claims no Mini TV it cannot
   * confirm — and does not downgrade to "browser only" either, because it has
   * not been told that. `unknown` is the state this module already has for
   * exactly this shape of ignorance.
   */
  it('claims nothing while the video registry has not answered', () => {
    const rows = streamingRows(STREAMING_SERVICES, null, null);
    const youtube = rows.find((r) => r.key === 'streaming:youtube')!;
    expect(youtube.readiness).toBe('unknown');
    expect(youtube.playKey).toBe('connectors.streaming.play.registry_unread');
    // The six browser rows are unaffected: they never depended on the registry,
    // and they say nothing of their own either way.
    expect(rows.filter((r) => !r.playKey)).toHaveLength(6);
    expect(rows.filter((r) => r.playKey === 'connectors.streaming.play.registry_unread'))
      .toHaveLength(2);
  });

  /**
   * The registry answered and does not carry the slug. That is a real
   * disagreement between the seed table and `video.rs`, and the row names the
   * slug rather than silently offering a Mini TV that would 404 on press.
   */
  it('names the mismatch when the registry has dropped a claimed slug', () => {
    const withoutTwitch = TABLE.filter((p) => !p.slug.startsWith('twitch'));
    const rows = streamingRows(STREAMING_SERVICES, withoutTwitch, null);
    const twitch = rows.find((r) => r.key === 'streaming:twitch')!;
    expect(twitch.blockedKey).toBe('connectors.streaming.registry_missing');
    expect(twitch.blockedParams?.slug).toContain('twitch');
    // No play sentence: `blockedKey` already says the Mini TV is not on offer
    // and names the slug, and the browser panel is the family's sentence. A
    // third paragraph would say the same thing twice.
    expect(twitch.playKey).toBeUndefined();
    // Still pressable: opening inside Astral never depended on the registry.
    // And the primary fell back to the mounted surface, so there is no second
    // "inside Astral" button on this row — while the separate window, which was
    // never this row's primary, stays.
    expect(twitch.actionKey).toBe('connectors.streaming.action_mounted');
    expect(twitch.mountKey).toBeUndefined();
    expect(twitch.appKey).toBe('connectors.streaming.action_app');
    assertTranslated(twitch.blockedKey!);
  });
});

describe('the session signal is rendered as six states, not two', () => {
  /** A report, built the way `browser_session_probe` answers one. */
  const report = (probes: Record<string, unknown>[]): SiteSessionReport =>
    parseSessionProbeReport({ probes, probed_at_ms: 1, store: 'default', cookie_names_read: true });

  const probe = (
    domain: string,
    evidence: string,
    authCookieKnown: boolean,
  ): Record<string, unknown> => {
    const states: Record<string, { has_data: boolean | null; signed_in: boolean | null }> = {
      known_auth_cookie: { has_data: true, signed_in: true },
      no_data: { has_data: false, signed_in: false },
      data_records_only: { has_data: true, signed_in: null },
      unsupported_platform: { has_data: null, signed_in: null },
      lookup_failed: { has_data: null, signed_in: null },
    };
    return {
      domain,
      ...states[evidence]!,
      evidence,
      data_types: states[evidence]!.has_data ? ['cookies'] : [],
      auth_cookie_known: authCookieKnown,
    };
  };

  /** All eight domains answered, which is what the menu actually asks about. */
  const everything = (pick: (domain: string) => [string, boolean]): SiteSessionReport =>
    report(
      STREAMING_SERVICES.map((service) => {
        const [evidence, known] = pick(service.domain);
        return probe(service.domain, evidence, known);
      }),
    );

  /** The only route to a positive claim: a known auth cookie was present. */
  it('says signed in only when a known auth cookie was found', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything((d) =>
        d === 'crunchyroll.com' ? ['known_auth_cookie', true] : ['data_records_only', false],
      ),
    );
    const row = rows.find((r) => r.key === 'streaming:crunchyroll')!;
    expect(row.sessionKey).toBe('connectors.session.signed_in');
    expect(row.sessionTone).toBe('known');
  });

  /**
   * The state this whole module exists for. Visiting a site once without
   * signing in leaves data records — measured on all eight — so `hasData`
   * proves presence and proves nothing about a session. It must render as
   * neither of the other two, whichever of the two "cannot tell" words it gets.
   */
  it('never renders "we have data but cannot tell" as signed in or signed out', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything((d) =>
        d === 'crunchyroll.com' ? ['data_records_only', true] : ['data_records_only', false],
      ),
    );
    for (const key of ['streaming:netflix', 'streaming:crunchyroll']) {
      const row = rows.find((r) => r.key === key)!;
      expect(row.sessionKey, key).not.toBe('connectors.session.signed_in');
      expect(row.sessionKey, key).not.toBe('connectors.session.signed_out');
      // And it is never painted with the colour a confirmed session gets.
      expect(row.sessionTone, key).toBe('uncertain');
      expect(row.sessionTone, key).not.toBe('known');
    }
  });

  /**
   * `auth_cookie_known` is the distinction the frontend did not have. For seven
   * of the eight it is `false`, which means `signedIn` can never be `true`
   * there however signed in the user is — the cookie table has one entry on
   * purpose, because a guessed cookie name is a false positive with nothing
   * behind it. "Astral has no way to tell for this service" is a different
   * sentence from "Astral looked and could not tell", and both ship.
   */
  it('separates "no way to tell" from "looked and could not tell"', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything((d) =>
        d === 'crunchyroll.com' ? ['data_records_only', true] : ['data_records_only', false],
      ),
    );
    const netflix = rows.find((r) => r.key === 'streaming:netflix')!;
    const crunchyroll = rows.find((r) => r.key === 'streaming:crunchyroll')!;
    expect(netflix.sessionKey).toBe('connectors.session.cannot_check');
    expect(crunchyroll.sessionKey).toBe('connectors.session.seen_cannot_tell');
    expect(netflix.sessionKey).not.toBe(crunchyroll.sessionKey);
    assertTranslated(netflix.sessionKey!);
    assertTranslated(crunchyroll.sessionKey!);
  });

  it('says signed out only when the probe found no storage at all', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything((d) => (d === 'netflix.com' ? ['no_data', false] : ['data_records_only', false])),
    );
    const row = rows.find((r) => r.key === 'streaming:netflix')!;
    expect(row.sessionKey).toBe('connectors.session.signed_out');
    expect(row.sessionTone).toBe('none');
  });

  /**
   * The reconciliation's own line. The command is query-by-domain now, so a
   * domain missing from the answer is the answer being wrong — not a cheerful
   * claim that the user has never opened it.
   */
  it('names a domain the probe answered without, instead of calling it unopened', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      // Only Netflix was answered for. The other seven were asked about and
      // skipped, which is a defect in the probe and not a fact about them.
      report([probe('netflix.com', 'data_records_only', false)]),
    );
    const disney = rows.find((r) => r.key === 'streaming:disney-plus')!;
    expect(disney.sessionKey).toBe('connectors.session.not_probed');
    expect(disney.sessionTone).toBe('uncertain');
    assertTranslated(disney.sessionKey!);
  });

  /**
   * No command, no signal. The row says so rather than picking one of the
   * other five, which is the same refusal `catalogVerdict` makes about
   * `reached`.
   */
  it('says it cannot report at all when there is no session command', () => {
    for (const absent of [
      null,
      {
        available: false as const,
        reason: '`browser_session_probe` is not registered in this build',
      },
    ]) {
      const rows = streamingRows(STREAMING_SERVICES, TABLE, absent);
      for (const row of rows) {
        expect(row.sessionKey).toBe('connectors.session.no_information');
        expect(row.sessionTone).toBe('uncertain');
      }
    }
  });

  /**
   * A platform with no readable data store is the same admission, per row.
   * `hasData: null` is "could not look", and reporting it as `false` would
   * claim a check that never ran — which would read as `signed-out` on all
   * eight rows on Windows and Linux.
   */
  it('admits to nothing on a platform whose store cannot be read', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything(() => ['unsupported_platform', false]),
    );
    for (const row of rows) {
      expect(row.sessionKey).toBe('connectors.session.no_information');
      expect(row.sessionTone).toBe('uncertain');
      expect(row.sessionKey).not.toBe('connectors.session.signed_out');
    }
  });

  it('has a sentence for all six verdicts, in both languages', () => {
    for (const verdict of [
      'signed-in',
      'seen-cannot-tell',
      'cannot-check',
      'signed-out',
      'no-information',
      'not-probed',
    ] as const) {
      assertTranslated(sessionKey(verdict));
    }
    assertTranslated('connectors.session.unavailable_note');
  });

  /**
   * The copy itself has to carry the distinction, because the colour cannot.
   * If these ever stop admitting they cannot tell, the row is back to implying
   * a session it has not verified.
   */
  it('spells out the uncertainty rather than hinting at it', () => {
    // The row line admits it in a line…
    expect(en['connectors.session.seen_cannot_tell']).toMatch(/can.t tell/i);
    expect(en['connectors.session.cannot_check']).toMatch(/no way to tell/i);
    expect(es['connectors.session.seen_cannot_tell']).toMatch(/no se sabe/i);
    expect(es['connectors.session.cannot_check']).toMatch(/no hay forma de saberlo/i);
    // …and the tooltip carries the argument, which is where it belongs rather
    // than four wrapped lines into a row.
    expect(en['connectors.session.seen_cannot_tell.detail']).toMatch(/not proof you are signed out/i);
    expect(en['connectors.session.seen_cannot_tell.detail']).toMatch(/rename/i);
    expect(en['connectors.session.cannot_check.detail']).toMatch(/does that too/i);
    expect(en['connectors.session.cannot_check.detail']).toMatch(/guessed name/i);
    expect(es['connectors.session.seen_cannot_tell.detail']).toMatch(/no prueba/i);
    expect(es['connectors.session.cannot_check.detail']).toMatch(/nombre adivinado/i);
  });

  /**
   * And every row that states a session also carries the explanation behind
   * it. A short line with nothing behind it would be the menu asserting a
   * verdict and refusing to show its working.
   */
  it('pairs every session line with a translated detail', () => {
    const rows = streamingRows(
      STREAMING_SERVICES,
      TABLE,
      everything(() => ['data_records_only', false]),
    );
    for (const row of rows) {
      expect(row.sessionKey, `${row.key} has no session line`).toBeTruthy();
      expect(row.sessionDetailKey, `${row.key} has no session detail`).toBeTruthy();
      assertTranslated(row.sessionDetailKey!);
    }
  });

  /** No cookie value is read, returned or logged — said in the copy too. */
  it('promises in both languages that no cookie value is read', () => {
    expect(en['connectors.session.unavailable_note']).toMatch(/no cookie value/i);
    expect(es['connectors.session.unavailable_note']).toMatch(/valor de una cookie/i);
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
        provider({ slug: 'soundcloud', audioOnly: true, borrowedPlayerId: true }),
      ]),
      ...streamingRows(STREAMING_SERVICES, TABLE, null),
      ...streamingRows(STREAMING_SERVICES, null, null),
      ...streamingRows(STREAMING_SERVICES, [], null),
      ...browserRows([site({ host: 'a.com' }), site({ host: 'b.com', visits: 3 })]),
    ];
    for (const row of rows) {
      assertTranslated(row.subtitleKey);
      assertTranslated(readinessKey(row.readiness));
      if (row.actionKey) assertTranslated(row.actionKey);
      if (row.blockedKey) assertTranslated(row.blockedKey);
      if (row.secondaryKey) assertTranslated(row.secondaryKey);
      if (row.playKey) assertTranslated(row.playKey);
      if (row.sessionKey) assertTranslated(row.sessionKey);
      if (row.sessionDetailKey) assertTranslated(row.sessionDetailKey);
      for (const badge of row.badgeKeys) assertTranslated(badge);
    }
  });

  it('has a translated label for every readiness state', () => {
    for (const state of [
      'ready',
      'needs-session',
      'needs-link',
      'demo',
      'unknown',
      'unreachable',
    ] as const) {
      assertTranslated(readinessKey(state));
    }
  });

  it('keys are unique across every family', () => {
    const keys = [
      ...uadpRows(catalog({ services: [service({ id: 'youtube' })] })).map((r) => r.key),
      ...minitvRows([provider({ slug: 'youtube' })]).map((r) => r.key),
      ...streamingRows(STREAMING_SERVICES, TABLE, null).map((r) => r.key),
      ...browserRows([site({ host: 'youtube' })]).map((r) => r.key),
    ];
    // `youtube` deliberately appears as a service, a provider, a streaming
    // brand and a site: the family prefix is what keeps them apart, and
    // without it Solid's keyed `<For>` would collapse four rows into one.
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
