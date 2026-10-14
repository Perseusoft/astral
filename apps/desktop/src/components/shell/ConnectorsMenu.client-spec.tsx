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
    expect(commands).toContain('site_sessions');
    expect(commands.size, `unexpected commands: ${[...commands].join(', ')}`).toBe(2);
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
      if (command === 'site_sessions') {
        return Promise.resolve([
          { domain: 'crunchyroll.com', hasData: true, signedIn: true },
          { domain: 'netflix.com', hasData: true, signedIn: null },
          { domain: 'max.com', hasData: true, signedIn: false },
        ]);
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    // Crunchyroll: the one positive claim.
    expect(text).toContain('Signed in');
    // Netflix: present, unreadable, and said so in words.
    expect(text).toContain('cannot tell whether you are signed in');
    // Max: the explicit negative.
    expect(text).toContain('Not signed in');
    // Disney+ was never mentioned by the report.
    expect(text).toContain('Not opened in Astral yet');
  });

  /**
   * No session command at all. Every row says so, and the family note names
   * why — rather than eight rows quietly reading "not opened", which would be
   * a claim about the user's machine made on no evidence.
   */
  it('says it cannot report sessions when the command is missing', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'site_sessions') {
        return Promise.reject('Command site_sessions not found');
      }
      return Promise.resolve(PROVIDER_TABLE);
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('cannot report sign-in state');
    expect(text).toContain('No cookie value is ever read');
    expect(text).not.toContain('Signed in —');
  });

  /**
   * How it plays, which is the whole refocus. Both sentences on screen at once,
   * because both capabilities are real and only one of them is the Mini TV.
   */
  it('states how each service plays, and keeps the two kinds apart', async () => {
    invoke.mockResolvedValue(PROVIDER_TABLE);
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('full site in an Astral browser panel');
    expect(text).toContain('Plays in the Mini TV');
    // Twitch has no time API in the registry, so the row warns before it is pressed.
    expect(text).toContain('popping it out restarts from the beginning');
  });

  /**
   * The registry answered without `twitch`. The row must not keep offering a
   * Mini TV that would 404 — it names the slug and falls back to the site.
   */
  it('names a Mini TV claim the registry no longer carries', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'site_sessions') return Promise.resolve([]);
      return Promise.resolve(PROVIDER_TABLE.filter((p) => !p.slug.startsWith('twitch')));
    });
    mount();
    pressCmdJ();
    await settle();

    const text = host.textContent ?? '';
    expect(text).toContain('video registry does not carry that');
    expect(text).toContain('twitch');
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
