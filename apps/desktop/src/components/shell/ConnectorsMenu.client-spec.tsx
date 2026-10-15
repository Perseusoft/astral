// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The menu, opened for real, with every `invoke` watched.
 *
 * ## The defect this file is here to keep dead
 *
 * Pressing ⌘J fired ten macOS keychain prompts. The menu's BYOK family read
 * `lib/byok-providers.ts` and called `byokLlmHasKey` once per provider inside
 * the open effect, so the shortcut asked the OS keychain for ten separate
 * secrets before drawing a single row — and macOS asks the user about each one.
 * The user reported it with one of those dialogs still on their screen.
 *
 * BYOK already lived in Settings → Keys. The menu's copy was the only thing
 * doing this, and it is gone. `connectors-reachable.test.ts` asserts that
 * statically, by grepping the component; this asserts it *dynamically*, which
 * is the stronger half: it dispatches the real `keydown` the real listener is
 * bound to, lets the open effect run, and then looks at every command the
 * component actually invoked. A static grep cannot see a call arriving through
 * a re-export or a helper; this can.
 *
 * ## Why this is a `client-spec`
 *
 * It needs Solid's *client* build and Solid's JSX transform, which only
 * `apps/desktop/vitest.solid.config.ts` provides — see that file's header. The
 * name keeps it out of the shared `vitest run`, where the JSX could not be
 * compiled at all. Run it with:
 *
 * ```
 * npx vitest run --config apps/desktop/vitest.solid.config.ts
 * ```
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { default: ConnectorsMenu } = await import('./ConnectorsMenu');
const { resetEmbedProviders } = await import('../video/embed-providers');
const { resetSiteSessions } = await import('../../lib/site-sessions');
const { resetVisitedSitesForTests } = await import('../../store/visited-sites');
const { dataStore } = await import('../../store/data');

/**
 * `browser_session_probe`'s answer when it has nothing to report.
 *
 * `probes: []` and `store: 'unavailable'` is what a machine whose data store
 * did not answer looks like, and it is the shape most tests here want: the menu
 * renders, and every row falls to a verdict that claims nothing.
 */
const EMPTY_PROBE_REPORT = {
  probes: [],
  probed_at_ms: 1_760_000_000_000,
  store: 'unavailable',
  cookie_names_read: false,
};

/**
 * One probe as Rust serialises it — snake_case, with `evidence` naming the rule
 * and `auth_cookie_known` saying whether a positive answer was even possible.
 */
function probe(
  domain: string,
  evidence: string,
  authCookieKnown = false,
): Record<string, unknown> {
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
}

/** Rust's video registry, as the two rows that matter would arrive. */
const PROVIDER_TABLE = [
  { slug: 'youtube', name: 'YouTube', live_capable: true, time_api: 'youtube-iframe-api' },
  { slug: 'twitch', name: 'Twitch', live_capable: true },
  { slug: 'twitch_vod', name: 'Twitch VOD' },
  { slug: 'vimeo', name: 'Vimeo', time_api: 'vimeo-player-js' },
  { slug: 'soundcloud', name: 'SoundCloud', audio_only: true, fixed_height_px: 400 },
];

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  resetEmbedProviders();
  resetSiteSessions();
  resetVisitedSitesForTests();
  // The primary press spawns a panel rather than invoking anything, so the
  // panel list is part of this file's observable surface now.
  dataStore.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

/** Mount the menu. It starts closed, exactly as it does in the app. */
function mount(): void {
  dispose = render(() => <ConnectorsMenu />, host);
}

/**
 * Open it the way a user does.
 *
 * The real `keydown` listener on `window`, with the real modifier — not a call
 * into a test-only hook. A previous agent used this same path to open the menu
 * for a screenshot, which is the point: it runs the shortcut, and there is no
 * instrumentation left behind to forget to remove.
 */
function pressCmdJ(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }));
}

/** Let the open effect's promises settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('opening the menu does not go near the keychain', () => {
  /**
   * The assertion the bug report earns. Any of these commands reaching Rust on
   * an open is a keychain prompt, or ten.
   */
  it('invokes no secret or BYOK command when ⌘J opens it', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();

    const commands = invoke.mock.calls.map((call) => String(call[0]));
    expect(commands.length, 'the menu invoked nothing at all').toBeGreaterThan(0);
    for (const forbidden of [
      'byok_llm_has_key',
      'byok_llm_complete',
      'secret_get',
      'secret_set',
      'secret_delete',
    ]) {
      expect(commands, `the menu invoked ${forbidden} on open`).not.toContain(forbidden);
    }
    // And nothing keychain-shaped under any other name.
    for (const command of commands) {
      expect(command, `${command} looks like a secret read`).not.toMatch(/byok|secret|keychain/i);
    }
  });

  /**
   * Ten prompts came from ten calls. Opening the menu repeatedly must not
   * multiply whatever it *does* ask Rust for either — the open effect is
   * `untrack`ed precisely so a retry storm cannot happen, and a regression
   * there would show up as a growing call count rather than as an error.
   */
  it('asks Rust a bounded number of things, however often it is opened', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();
    const first = invoke.mock.calls.length;

    pressCmdJ(); // close
    pressCmdJ(); // open again
    await settle();
    pressCmdJ();
    pressCmdJ();
    await settle();

    // The provider table is cached after a success; sessions are re-read on
    // every open, which is deliberate and is one call.
    expect(first).toBeLessThanOrEqual(2);
    expect(invoke.mock.calls.length).toBeLessThanOrEqual(first + 4);
  });

  it('reads only the video registry and the session signal', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();

    const commands = new Set(invoke.mock.calls.map((call) => String(call[0])));
    expect(commands).toContain('video_embed_providers');
    expect(commands).toContain('browser_session_probe');
    expect(commands.size, `unexpected commands: ${[...commands].join(', ')}`).toBe(2);
  });

  /**
   * The argument, which is the whole reconciliation.
   *
   * `browser_session_probe` is query-by-domain: it answers only about what it
   * is asked. The old frontend called a no-argument command and read the result
   * as an enumeration, so a domain it never asked about came back absent and
   * was rendered as "never opened" — a confident claim about the user's machine
   * made on no evidence at all.
   *
   * So the list handed to Rust must be the list drawn on screen. Asserted here
   * against the brand names actually in the DOM rather than against the seed
   * table, because comparing the table to itself would pass with the menu
   * rendering nothing.
   */
  it('asks browser_session_probe about exactly the domains it renders', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const call = invoke.mock.calls.find((c) => String(c[0]) === 'browser_session_probe');
    expect(call, 'the menu never asked about any domain').toBeDefined();
    const domains = (call![1] as { domains: string[] }).domains;
    expect(Array.isArray(domains), 'domains is not an array').toBe(true);

    // Every domain asked about belongs to a row on screen, and every row on
    // screen was asked about.
    const text = host.textContent ?? '';
    for (const domain of domains) {
      expect(text, `asked about ${domain}, which is not rendered`).toContain(domain);
    }
    for (const domain of [
      'netflix.com',
      'primevideo.com',
      'disneyplus.com',
      'max.com',
      'tv.apple.com',
      'crunchyroll.com',
      'youtube.com',
      'twitch.tv',
    ]) {
      expect(text, `${domain} is not on screen`).toContain(domain);
      expect(domains, `${domain} is rendered but was never probed`).toContain(domain);
    }
    expect(domains).toHaveLength(8);
  });
});

describe('the menu draws the families when it opens', () => {
  it('shows the eight streaming brands, by name', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    for (const brand of [
      'Netflix',
      'Prime Video',
      'Disney+',
      'HBO Max',
      'Apple TV+',
      'Crunchyroll',
      'YouTube',
      'Twitch',
    ]) {
      expect(text, `${brand} is not on screen`).toContain(brand);
    }
  });

  /**
   * "More sources" is the registry minus what streaming claimed, so Vimeo and
   * SoundCloud are there and neither half of Twitch is listed twice.
   */
  it('lists the unclaimed providers and nothing twice', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('Vimeo');
    expect(text).toContain('SoundCloud');
    // One Twitch row, in the streaming family. `Twitch VOD` would be a second.
    expect(text).not.toContain('Twitch VOD');
  });

  /**
   * The three-state session rendering, end to end through the real component.
   * `hasData: true, signedIn: null` must reach the DOM as "cannot tell" and as
   * neither of its neighbours.
   */
  it('renders the unreadable session as neither signed in nor signed out', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') {
        return Promise.resolve({
          ...EMPTY_PROBE_REPORT,
          store: 'default',
          cookie_names_read: true,
          probes: [
            probe('crunchyroll.com', 'known_auth_cookie', true),
            probe('netflix.com', 'data_records_only', false),
            probe('max.com', 'no_data', false),
            probe('primevideo.com', 'data_records_only', false),
            probe('disneyplus.com', 'lookup_failed', false),
            probe('tv.apple.com', 'data_records_only', false),
            probe('youtube.com', 'data_records_only', false),
            probe('twitch.tv', 'data_records_only', false),
          ],
        });
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    // Crunchyroll: the one positive claim, and the only service a positive
    // claim is even possible for.
    expect(text).toContain('Signed in');
    // Netflix: data records, no cookie name known, so no way to tell at all.
    expect(text).toContain('No way to tell');
    // Max: no storage anywhere, which is the one sound negative.
    expect(text).toContain('Not signed in \u2014 nothing stored for this site');
    // Disney+: the probe answered and the lookup failed. Not a claim.
    expect(text).toContain('report sign-in state here');
    // And the verdict this used to render for a domain it had never asked
    // about is gone from the whole menu.
    expect(text).not.toContain('Not opened in Astral yet');

    // The argument did not vanish with the long row copy \u2014 it moved to the
    // tooltip, which is the honesty requirement surviving the tidy-up. A short
    // verdict with nothing behind it would be the menu refusing to show its
    // working.
    const titles = [...host.querySelectorAll('[title]')]
      .map((el) => el.getAttribute('title') ?? '')
      .join(' | ');
    expect(titles).toContain('opening it once without signing in does that too');
    expect(titles).toContain('a guessed name would report you signed in when you are not');
  });

  /**
   * The absence case, through the real component. Seven domains were asked
   * about and skipped, and the rows must name that as a defect in the probe
   * rather than as seven accounts the user has never opened.
   */
  it('names a domain the probe answered without, rather than calling it unopened', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') {
        return Promise.resolve({
          ...EMPTY_PROBE_REPORT,
          store: 'default',
          cookie_names_read: true,
          probes: [probe('netflix.com', 'data_records_only', false)],
        });
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('The probe answered without this site');
    expect(text).not.toContain('Not opened in Astral yet');
    const titles = [...host.querySelectorAll('[title]')]
      .map((el) => el.getAttribute('title') ?? '')
      .join(' | ');
    expect(titles).toContain('defect in the probe, not a fact about your account');
  });

  /**
   * A shape the parser refuses. `signed_in: "yes"` is the dangerous one — a
   * string is truthy — and the menu must stay usable while saying so in words
   * rather than rendering eight confident rows off a payload it could not read.
   */
  it('names a disagreeing shape instead of rendering it', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') {
        return Promise.resolve({
          ...EMPTY_PROBE_REPORT,
          probes: [
            {
              domain: 'netflix.com',
              has_data: true,
              signed_in: 'yes',
              evidence: 'data_records_only',
              data_types: [],
              auth_cookie_known: false,
            },
          ],
        });
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('neither a boolean nor null');
    expect(text).toContain('Netflix');
    expect(text).not.toContain('Signed in \u2014 Astral can see');
  });

  /**
   * No session command at all. Every row says so, and the family note names
   * why — rather than eight rows quietly reading "not opened", which would be
   * a claim about the user's machine made on no evidence.
   */
  it('says it cannot report sessions when the command is missing', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') {
        return Promise.reject('Command browser_session_probe not found');
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    // The family note names why, once, and carries the parser's own reason
    // verbatim rather than swallowing it into a tracing::warn nobody reads.
    expect(text).toContain('This build cannot read sign-in state');
    expect(text).toContain('`browser_session_probe` is not registered in this build');
    expect(text).toContain('No cookie value is ever read');
    // And every row says it individually rather than guessing one of the five
    // verdicts it has no evidence for.
    expect(text).toContain('report sign-in state here');
    expect(text).not.toContain('No way to tell');
    expect(text).not.toContain('Not signed in');
    expect(text).not.toContain('Not opened in Astral yet');
  });

  /**
   * How it plays, which is the whole refocus — now said at the right altitude.
   * Both capabilities are real and only one of them is the Mini TV, so both
   * sentences are on screen; the browser-panel one is on the family paragraph
   * and the Mini TV one is on the two rows it is true of.
   */
  it('states how each service plays, and keeps the two kinds apart', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    // Said once, at family level.
    expect(text).toContain('full site in a browser panel');
    expect(text).toContain('Plays in the Mini TV');
    // Twitch has no time API in the registry, so the row warns before it is pressed.
    expect(text).toContain('popping it out restarts from the beginning');
  });

  /**
   * The six identical paragraphs.
   *
   * Every browser-panel row repeated *"Plays as the full site in an Astral
   * browser panel — your own login, DRM as the service serves it"*, under a
   * family paragraph that had already said it. Six copies pushed each row to
   * four lines and buried the one line that differs per row, the session state.
   * The sentence appears once in the menu now, and that count is the assertion.
   */
  it('says the browser-panel sentence once in the whole menu, not six times', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    const occurrences = (needle: string): number => text.split(needle).length - 1;
    // The *explanation* of the browser panel, which is the thing that used to
    // be repeated six times. Its own words, not the words shared with the
    // secondary button's label — every row carries that label now, on purpose,
    // and counting it would be counting the fix as the defect.
    expect(occurrences('DRM is served exactly as the service serves it')).toBe(1);
    // And the old per-row wording is gone entirely.
    expect(occurrences('full site in an Astral browser panel')).toBe(0);
    expect(occurrences('DRM as the service serves it')).toBe(0);
    // The two Mini TV rows genuinely differ from each other and keep theirs.
    expect(occurrences('Plays in the Mini TV')).toBe(2);
    expect(occurrences('keeps your place when you pop it out')).toBe(1);
    expect(occurrences('popping it out restarts from the beginning')).toBe(1);
  });

  /**
   * And nothing in the menu may imply a service is known to play behind a
   * login. Playback behind a sign-in was not tested anywhere — there are no
   * accounts — so "works", "supported" and "verified" have no business being
   * said about any of the eight.
   */
  it('never claims a service is known to play', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    for (const claim of [/plays fine/i, /verified/i, /fully supported/i, /known to work/i]) {
      expect(text, `the menu claims ${claim}`).not.toMatch(claim);
    }
    expect(text).toContain('Nothing here has been tested playing behind a login');
  });

  /**
   * The registry answered without `twitch`. The row must not keep offering a
   * Mini TV that would 404 — it names the slug and falls back to the site.
   */
  it('names a Mini TV claim the registry no longer carries', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
      return Promise.resolve(PROVIDER_TABLE.filter((p) => !p.slug.startsWith('twitch')));
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('video registry does not carry that');
    expect(text).toContain('twitch');
  });

  /**
   * The press, and exactly what each of the four buttons produces.
   *
   * This started as the test the feature was missing: `streaming_app_open` was
   * compiled, unit-tested in Rust and called by nothing, so the window had
   * never opened once. It then opened on the first press — and the user said
   * *"casi solo que lo abrio en una nueva venta tiene que abrirse como
   * componente de astral no abrir unannueva ventana"*. So the primary moved to
   * the mounted surface and the window kept a button of its own, and the
   * assertions below are about keeping the two *distinguishable*: same webview,
   * different container, and the container is what the user is choosing.
   *
   * What this does **not** prove: that a window appears or that a player
   * paints. There is no window system here. It proves which code path each
   * visible label is wired to, and — for the window — the command name and
   * argument spelling Rust reads.
   */
  describe('pressing a streaming row', () => {
    /** Every brand in the streaming family, so a row can be told from a section. */
    const BRANDS = [
      'Netflix',
      'Prime Video',
      'Disney+',
      'HBO Max',
      'Apple TV+',
      'Crunchyroll',
      'YouTube',
      'Twitch',
    ];

    /**
     * One brand's row element.
     *
     * The outermost element that mentions exactly one of the eight brands and
     * contains a button — which is the row, not the section above it and not
     * the header row inside it.
     */
    function rowFor(brand: string): HTMLElement {
      const candidates = [...host.querySelectorAll('div')].filter((d) => {
        const text = d.textContent ?? '';
        return (
          text.includes(brand) &&
          BRANDS.filter((b) => text.includes(b)).length === 1 &&
          d.querySelector('button') !== null
        );
      });
      expect(candidates.length, `no row found for ${brand}`).toBeGreaterThan(0);
      return candidates[0] as HTMLElement;
    }

    /** A button in that row, by its exact visible label. */
    function buttonIn(row: HTMLElement, label: string): HTMLButtonElement {
      const match = [...row.querySelectorAll('button')].filter(
        (b) => (b.textContent ?? '').trim() === label,
      );
      expect(match.length, `no button labelled "${label}"`).toBe(1);
      return match[0] as HTMLButtonElement;
    }

    /** Rust says yes to the window and nothing else changes. */
    function mockOk(): void {
      invoke.mockImplementation((command: string) => {
        if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
        if (command === 'streaming_app_open') return Promise.resolve(null);
        return Promise.resolve(PROVIDER_TABLE);
      });
    }

    async function openMenu(): Promise<void> {
      mount();
      pressCmdJ();
      await settle();
    }

    /**
     * The primary, which is the whole correction.
     *
     * Pressing the row has to produce a surface **inside** Astral, and this
     * menu is deliberately not the thing that invokes `streaming_app_mount`:
     * the command needs the frame to attach the webview at, and only the panel
     * that owns the placeholder can measure one. So the observable here is the
     * panel, and `StreamingPanelBody.client-spec.tsx` is where the IPC it then
     * produces is pinned.
     */
    it('opens a streaming surface inside Astral, not a window', async () => {
      mockOk();
      await openMenu();

      buttonIn(rowFor('Netflix'), 'Open inside Astral').click();
      await settle();

      const panel = dataStore.panels.find((p) => p.kind === 'streaming');
      expect(panel, 'no streaming surface was opened').toBeDefined();
      expect(panel!.streamingServiceId).toBe('netflix');
      expect(panel!.title).toBe('Netflix');
      // An id, and no URL anywhere on the panel — Rust owns where a mounted
      // service points.
      expect(JSON.stringify(panel)).not.toContain('http');
      // And emphatically not the window, which is now a different button.
      expect(invoke.mock.calls.some((c) => c[0] === 'streaming_app_open')).toBe(false);
    });

    /** Each of the six carries its own id into the surface it opens. */
    it('opens the id the Rust table knows for each brand, inside Astral', async () => {
      mockOk();
      mount();

      for (const [brand, id] of [
        ['Netflix', 'netflix'],
        ['Prime Video', 'prime-video'],
        ['Disney+', 'disney-plus'],
        ['HBO Max', 'hbo-max'],
        ['Apple TV+', 'apple-tv-plus'],
        ['Crunchyroll', 'crunchyroll'],
      ] as const) {
        dataStore.clear();
        invoke.mockClear();
        mockOk();
        // Reopened with the real shortcut: a successful press closes the menu.
        pressCmdJ();
        await settle();
        buttonIn(rowFor(brand), 'Open inside Astral').click();
        await settle();
        const panel = dataStore.panels.find((p) => p.kind === 'streaming');
        expect(panel?.streamingServiceId, `${brand} opened the wrong id`).toBe(id);
      }
    });

    /** All eight can be opened inside Astral — the complaint restated. */
    it('offers the surface inside Astral on every one of the eight rows', async () => {
      mockOk();
      await openMenu();
      for (const brand of BRANDS) {
        expect(
          [...rowFor(brand).querySelectorAll('button')].some(
            (b) => (b.textContent ?? '').trim() === 'Open inside Astral',
          ),
          `${brand} has no way to open inside Astral`,
        ).toBe(true);
      }
    });

    /**
     * The two containers are never one button.
     *
     * They are the same webview with the same user agent, host policy and
     * cookie jar, and the only difference the user experiences is where it
     * appears — which is the thing they corrected. Two labels that did not each
     * name their container would reproduce the complaint with the code already
     * fixed underneath.
     */
    it('keeps "inside Astral" and "its own window" apart on the same row', async () => {
      mockOk();
      await openMenu();
      const labels = [...rowFor('Netflix').querySelectorAll('button')].map((b) =>
        (b.textContent ?? '').trim(),
      );
      expect(labels).toContain('Open inside Astral');
      expect(labels).toContain('Open in its own window');
      // The ambiguous wording, which was true of the window and is now true of
      // the surface, and so can be on neither.
      expect(labels).not.toContain('Open as app');
      // And the surface is offered above the window, which is the order of how
      // much each one is "a component of Astral".
      expect(labels.indexOf('Open inside Astral')).toBeLessThan(
        labels.indexOf('Open in its own window'),
      );
    });

    /**
     * The Spanish labels, because the user may be reading them and the next
     * thing that happens after reading one is pressing it.
     */
    it('reads "Abrir dentro de Astral" and "Abrir en su propia ventana" in Spanish', async () => {
      const { setLanguage } = await import('../../store/language');
      setLanguage('es');
      try {
        mockOk();
        await openMenu();

        const labels = [...rowFor('Netflix').querySelectorAll('button')].map((b) =>
          (b.textContent ?? '').trim(),
        );
        expect(labels).toContain('Abrir dentro de Astral');
        expect(labels).toContain('Abrir en su propia ventana');
        expect(labels).not.toContain('Abrir como app');

        buttonIn(rowFor('Netflix'), 'Abrir dentro de Astral').click();
        await settle();
        expect(dataStore.panels.find((p) => p.kind === 'streaming')?.streamingServiceId).toBe(
          'netflix',
        );
        expect(invoke.mock.calls.some((c) => c[0] === 'streaming_app_open')).toBe(false);
      } finally {
        setLanguage('en');
      }
    });

    /**
     * The argument name, measured through the real component.
     *
     * `#[tauri::command]` renames `service_id` to `serviceId`, and the wrong
     * spelling is a *runtime* missing-argument error that no type-check and no
     * static grep of the component would catch. So the assertion is on the
     * object that actually crossed the boundary.
     */
    it('sends streaming_app_open with serviceId, not service_id', async () => {
      mockOk();
      await openMenu();

      buttonIn(rowFor('Netflix'), 'Open in its own window').click();
      await settle();

      const call = invoke.mock.calls.find((c) => c[0] === 'streaming_app_open');
      expect(call, 'the button invoked no command at all').toBeDefined();
      expect(call![1]).toEqual({ serviceId: 'netflix' });
      // Spelled out, because `toEqual` above would also pass for a key added
      // alongside the right one.
      expect(Object.keys(call![1] as object)).toEqual(['serviceId']);
      expect(call![1]).not.toHaveProperty('service_id');
      // And an id, never a URL — Rust owns the table for that reason.
      expect(JSON.stringify(call![1])).not.toContain('http');
    });

    /** Each of the six sends its own id, and the ids are Rust's. */
    it('sends the id the Rust table knows for each brand', async () => {
      mockOk();
      // Mounted closed: the loop opens it, because ⌘J toggles and a press that
      // succeeded has closed it again by the next iteration.
      mount();

      for (const [brand, id] of [
        ['Netflix', 'netflix'],
        ['Prime Video', 'prime-video'],
        ['Disney+', 'disney-plus'],
        ['HBO Max', 'hbo-max'],
        ['Apple TV+', 'apple-tv-plus'],
        ['Crunchyroll', 'crunchyroll'],
      ] as const) {
        invoke.mockClear();
        mockOk();
        // Reopened with the real shortcut, because a successful press closes
        // the menu. Not remounted: a second render into the same host would
        // duplicate every row and `rowFor` would be choosing between two.
        pressCmdJ();
        await settle();
        buttonIn(rowFor(brand), 'Open in its own window').click();
        await settle();
        const call = invoke.mock.calls.find((c) => c[0] === 'streaming_app_open');
        expect(call![1], `${brand} sent the wrong id`).toEqual({ serviceId: id });
      }
    });

    /**
     * The Mini TV rows keep their primary and gain two buttons.
     *
     * YouTube's Mini TV is the finished, tested path and the only one that
     * keeps the playhead on pop-out, so pressing the row still opens the paste
     * field. The surface inside Astral and the separate window are both second
     * buttons on the same row — added beside the Mini TV, never over it.
     */
    it('leaves YouTube pressing the Mini TV, with both containers beside it', async () => {
      mockOk();
      await openMenu();

      const row = rowFor('YouTube');
      // The primary is still the Mini TV, and pressing it opens the field
      // rather than a surface or a window.
      buttonIn(row, 'Paste a link').click();
      await settle();
      expect(invoke.mock.calls.some((c) => c[0] === 'streaming_app_open')).toBe(false);
      expect(dataStore.panels.some((p) => p.kind === 'streaming')).toBe(false);
      expect(host.textContent ?? '').toContain('The link decides the provider');

      // The surface inside Astral is reachable from the same row.
      buttonIn(rowFor('YouTube'), 'Open inside Astral').click();
      await settle();
      expect(dataStore.panels.find((p) => p.kind === 'streaming')?.streamingServiceId).toBe(
        'youtube',
      );

      // And so is the window, which Rust serves for this id too.
      pressCmdJ();
      await settle();
      buttonIn(rowFor('YouTube'), 'Open in its own window').click();
      await settle();
      const call = invoke.mock.calls.find((c) => c[0] === 'streaming_app_open');
      expect(call![1]).toEqual({ serviceId: 'youtube' });
    });

    /**
     * The window kept its way in on all eight, demoted rather than deleted: it
     * is the only one of the two containers that has been *watched* working.
     */
    it('offers the separate window on every one of the eight rows', async () => {
      mockOk();
      await openMenu();
      for (const brand of BRANDS) {
        expect(
          [...rowFor(brand).querySelectorAll('button')].some(
            (b) => (b.textContent ?? '').trim() === 'Open in its own window',
          ),
          `${brand} has no way to open in a window of its own`,
        ).toBe(true);
      }
    });

    /**
     * The browser panel is still here and no longer confusable with the app.
     *
     * Being handed a browser when they wanted an app is the whole complaint, so
     * a row that offered both without distinguishing them would reproduce it.
     */
    it('names the browser panel as the browser, on its own button', async () => {
      mockOk();
      await openMenu();
      const row = rowFor('Netflix');
      const labels = [...row.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
      expect(labels).toContain('Open inside Astral');
      expect(labels).toContain('Open in its own window');
      expect(labels).toContain('Or open the full site in a browser panel');
      // The old wording, which is what the user read as "a web page".
      expect(labels).not.toContain('Open the site');
    });

    /** And it still opens a browser panel, not a window. */
    it('keeps the browser panel on the browser path', async () => {
      mockOk();
      await openMenu();
      buttonIn(rowFor('Netflix'), 'Or open the full site in a browser panel').click();
      await settle();
      expect(invoke.mock.calls.some((c) => c[0] === 'streaming_app_open')).toBe(false);
      // A browser panel, with its address bar — not the chromeless surface.
      expect(dataStore.panels.some((p) => p.kind === 'streaming')).toBe(false);
      expect(dataStore.panels.some((p) => p.kind === 'browser')).toBe(true);
    });

    /**
     * Rust refused, and the user is told why.
     *
     * Tauri rejects with the command's `Err(String)` as a bare string, and that
     * string is already written for a human. The menu stays open, because a
     * sentence shown in a menu that just closed is a sentence nobody reads.
     */
    it('shows the refusal and stays open when Rust says no', async () => {
      invoke.mockImplementation((command: string) => {
        if (command === 'browser_session_probe') return Promise.resolve(EMPTY_PROBE_REPORT);
        if (command === 'streaming_app_open') {
          return Promise.reject('could not build the Netflix window: no display');
        }
        return Promise.resolve(PROVIDER_TABLE);
      });
      await openMenu();

      buttonIn(rowFor('Netflix'), 'Open in its own window').click();
      await settle();

      const text = host.textContent ?? '';
      expect(text).toContain('could not build the Netflix window: no display');
      expect(text).toContain('Netflix');
      // Still open: the row, and the rest of the menu, are on screen.
      expect(text).toContain('Crunchyroll');
    });

    /** On success the menu gets out of the way. */
    it('closes once the window has been asked for', async () => {
      mockOk();
      await openMenu();
      buttonIn(rowFor('Netflix'), 'Open in its own window').click();
      await settle();
      expect(host.textContent ?? '').not.toContain('Crunchyroll');
    });

    /** And so does the primary, which is the one most presses will land on. */
    it('closes once the surface has been opened', async () => {
      mockOk();
      await openMenu();
      buttonIn(rowFor('Netflix'), 'Open inside Astral').click();
      await settle();
      expect(host.textContent ?? '').not.toContain('Crunchyroll');
    });

    /**
     * The window's Spanish label, apart from the surface's and the browser's.
     *
     * Three containers, three sentences, in the language the user may actually
     * be reading. "Abrir como app" used to be here and is retired in both
     * dictionaries: it was true of the window and is now true of the surface,
     * so it is the one wording that cannot stay.
     */
    it('reads "Abrir en su propia ventana" in Spanish, apart from the other two', async () => {
      const { setLanguage } = await import('../../store/language');
      setLanguage('es');
      try {
        mockOk();
        await openMenu();

        const labels = [...rowFor('Netflix').querySelectorAll('button')].map((b) =>
          (b.textContent ?? '').trim(),
        );
        expect(labels).toContain('Abrir en su propia ventana');
        expect(labels).toContain('Abrir dentro de Astral');
        expect(labels).toContain('O abrir el sitio completo en un panel de navegador');

        buttonIn(rowFor('Netflix'), 'Abrir en su propia ventana').click();
        await settle();
        const call = invoke.mock.calls.find((c) => c[0] === 'streaming_app_open');
        expect(call![1]).toEqual({ serviceId: 'netflix' });
      } finally {
        setLanguage('en');
      }
    });
  });

  it('closes on Escape, and the rows go with it', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();
    expect(host.textContent ?? '').toContain('Netflix');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(host.textContent ?? '').not.toContain('Netflix');
  });
});
