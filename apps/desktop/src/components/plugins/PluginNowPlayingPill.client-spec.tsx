// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { Show } = await import('solid-js');

/**
 * The plugin now-playing pill and its popover, rendered for real against the
 * fixtures, every `invoke` watched.
 *
 * What it pins: each control is a `plugin_action(playback.control)` to the
 * plugin (never a streaming or local-player command — the plugin's audio is
 * not Astral's); controls the manifest, the granted scopes or the state's
 * `capabilities` rule out are disabled; plugin text is text; and the popover
 * is a fixed `role="dialog"`, which is what the native-occlusion watcher
 * tracks.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { PluginNowPlayingPill } = await import('./PluginNowPlayingPill');
const store = await import('../../store/plugins');
const { dataStore } = await import('../../store/data');
const { nativeOcclusion, watchNativeOccluders } = await import('../../store/native-occlusion');
const fixtures = await import('../../lib/plugin-fixtures');
const { setLanguage } = await import('../../store/language');
const { setRendererTranslator } = await import('@astral/uadp-renderer');
const { t } = await import('../../i18n');
import type { PluginSummary } from '../../lib/commands';

const BOX = { x: 600, y: 8, left: 600, top: 8, right: 900, bottom: 32, width: 300, height: 24 };

let dispose: (() => void) | undefined;
let stopWatch: (() => void) | undefined;
let host: HTMLDivElement;
const originalRect = Element.prototype.getBoundingClientRect;
const originalRaf = globalThis.requestAnimationFrame;

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const actions = () => invoke.mock.calls.filter((c) => c[0] === 'plugin_action').map((c) => c[1]);
const commandsSeen = () => invoke.mock.calls.map((c) => String(c[0]));

async function load(summary: PluginSummary, state: Record<string, unknown>) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'plugins_list') return Promise.resolve([summary]);
    if (cmd === 'plugin_state') return Promise.resolve(state);
    if (cmd === 'plugin_action') return Promise.resolve(state);
    return Promise.resolve(null);
  });
  await store.refreshPlugins();
  await settle();
  invoke.mockClear();
}

function mount() {
  dispose = render(
    () => <Show when={store.pluginNowPlaying()}>{(np) => <PluginNowPlayingPill np={np()} />}</Show>,
    host,
  );
}

beforeEach(() => {
  setLanguage('en');
  setRendererTranslator(t);
  invoke.mockReset();
  store.resetPluginsForTests();
  nativeOcclusion.resetForTests();
  dataStore.clear();
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...BOX, toJSON: () => BOX } as unknown as DOMRect;
  };
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  stopWatch?.();
  stopWatch = undefined;
  host.remove();
  Element.prototype.getBoundingClientRect = originalRect;
  globalThis.requestAnimationFrame = originalRaf;
});

describe('the pill', () => {
  it('shows the song and sends play/pause/next to the plugin, and nothing to Astral players', async () => {
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState());
    mount();
    expect(host.querySelector('[data-plugin-pill-title]')?.textContent).toBe('Flowers');

    (host.querySelector('[data-plugin-control="toggle"]') as HTMLButtonElement).click();
    (host.querySelector('[data-plugin-control="next"]') as HTMLButtonElement).click();
    (host.querySelector('[data-plugin-control="previous"]') as HTMLButtonElement).click();
    await settle();

    expect(actions()).toEqual([
      { pluginId: 'homefi', action: 'playback.control', params: { action: 'toggle' } },
      { pluginId: 'homefi', action: 'playback.control', params: { action: 'next' } },
      { pluginId: 'homefi', action: 'playback.control', params: { action: 'previous' } },
    ]);
    expect(commandsSeen().some((c) => c.startsWith('streaming_media') || c === 'media_local_state')).toBe(false);
  });

  it('greys "previous" when the app cannot go back', async () => {
    await load(
      fixtures.fixtureMusicSummary(),
      fixtures.fixturePlaybackState({ capabilities: { seek: false, volume: false, previous: false } }),
    );
    mount();
    const prev = host.querySelector('[data-plugin-control="previous"]') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    prev.click();
    await settle();
    expect(actions()).toEqual([]);
  });

  it('greys every control without the player:control scope', async () => {
    await load(fixtures.fixtureMusicSummary({ scopes: ['player:read'] }), fixtures.fixturePlaybackState());
    mount();
    for (const c of ['previous', 'toggle', 'next']) {
      expect((host.querySelector(`[data-plugin-control="${c}"]`) as HTMLButtonElement).disabled, c).toBe(true);
    }
  });

  it('draws plugin text as text, never as markup', async () => {
    const evil = { ...fixtures.fixtureTrack(0), title: '<img src=x onerror="window.__pwned=1">' };
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState({ item: evil }));
    mount();
    expect(host.querySelector('[data-plugin-pill-title]')?.textContent).toBe('<img src=x onerror="window.__pwned=1">');
    expect(host.querySelector('img[src="x"]')).toBeNull();
  });

  it('leaves without an error when the app closes', async () => {
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState());
    mount();
    expect(host.querySelector('[data-plugin-pill]')).not.toBeNull();
    store.applyPluginPresence({ pluginId: 'homefi', type: 'music', status: 'absent' });
    await settle();
    expect(host.querySelector('[data-plugin-pill]')).toBeNull();
  });
});

describe('the popover', () => {
  it('is a fixed dialog the native-occlusion watcher tracks, and closes on Escape', async () => {
    stopWatch = watchNativeOccluders(document.body);
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState());
    mount();
    (host.querySelector('[data-plugin-pill-open]') as HTMLButtonElement).click();
    await settle();

    const pop = document.querySelector('[data-plugin-popover="homefi"]') as HTMLElement;
    expect(pop).not.toBeNull();
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.style.position).toBe('fixed');
    expect(nativeOcclusion.popupRects().length).toBe(1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(document.querySelector('[data-plugin-popover]')).toBeNull();
    expect(nativeOcclusion.popupRects().length).toBe(0);
  });

  it('offers seek and volume only where the app declares them, and sends them bounded', async () => {
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState());
    mount();
    (host.querySelector('[data-plugin-pill-open]') as HTMLButtonElement).click();
    await settle();
    const pop = document.querySelector('[data-plugin-popover]') as HTMLElement;
    const volume = pop.querySelector('[data-music-volume]') as HTMLInputElement;
    expect(volume.disabled).toBe(false);
    volume.value = '40';
    volume.dispatchEvent(new Event('change'));
    await settle();
    expect(actions()).toContainEqual({ pluginId: 'homefi', action: 'playback.control', params: { action: 'volume', value: 0.4 } });
    dispose?.();
    store.resetPluginsForTests();

    await load(
      fixtures.fixtureMusicSummary(),
      fixtures.fixturePlaybackState({ capabilities: { seek: false, volume: false, shuffle: false, repeat: false, previous: true } }),
    );
    host.innerHTML = '';
    mount();
    (host.querySelector('[data-plugin-pill-open]') as HTMLButtonElement).click();
    await settle();
    const pop2 = document.querySelector('[data-plugin-popover]') as HTMLElement;
    expect((pop2.querySelector('[data-music-volume]') as HTMLInputElement).disabled).toBe(true);
    expect(pop2.querySelector('[data-music-seek]')?.getAttribute('aria-disabled')).toBe('true');
    expect((pop2.querySelector('[data-music-control="shuffle"]') as HTMLButtonElement).disabled).toBe(true);
    expect((pop2.querySelector('[data-music-control="previous"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('"Open in Astral" opens the plugin panel', async () => {
    await load(fixtures.fixtureMusicSummary(), fixtures.fixturePlaybackState());
    mount();
    (host.querySelector('[data-plugin-pill-open]') as HTMLButtonElement).click();
    await settle();
    (document.querySelector('[data-plugin-open-panel]') as HTMLButtonElement).click();
    await settle();
    expect(dataStore.panels.filter((p) => p.kind === 'plugin').map((p) => p.pluginId)).toEqual(['homefi']);
    expect(document.querySelector('[data-plugin-popover]')).toBeNull();
  });
});
