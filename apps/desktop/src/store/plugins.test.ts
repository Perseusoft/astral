// @vitest-environment jsdom
/**
 * `store/plugins.ts` against the §10.5 contract, through the fixture backend
 * (`lib/plugin-fixtures.ts`), plus the Tauri wiring with `invoke`/`listen`
 * mocked to pin command and argument names.
 *
 * What it pins: summaries are normalized, `plugin:presence` drops the state
 * when a plugin stops being connected (the pill leaves without an error), a
 * plugin that starts playing gets a stamp on the shared media counter, and the
 * opt-in "pause Astral's video" is the only path by which a plugin pauses
 * anything in Astral.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const store = await import('./plugins');
const media = await import('./streaming-media');
const commands = await import('../lib/commands');
const fixtures = await import('../lib/plugin-fixtures');
const { pickNowPlayingSource } = await import('../lib/now-playing-source');

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

let backend: ReturnType<typeof fixtures.createFixtureBackend> | null = null;

beforeEach(() => {
  invoke.mockReset();
  handlers.clear();
  store.resetPluginsForTests();
  media.resetStreamingMediaForTests();
});

afterEach(() => {
  backend?.dispose();
  backend = null;
  commands.setPluginBackend(null);
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

function useFixtures(paired = true) {
  backend = fixtures.createFixtureBackend({ paired });
  commands.setPluginBackend(backend);
  return backend;
}

describe('the list', () => {
  it('loads, normalizes and fetches the state of connected plugins', async () => {
    useFixtures(true);
    const stop = store.installPluginsBridge();
    await settle();
    expect(store.pluginsStore.loaded()).toBe(true);
    expect(store.pluginsStore.list().map((p) => p.id)).toEqual(['homefi', 'exporter', 'tasker']);
    expect(store.pluginPlayback('homefi')?.item?.title).toBe('Flowers');
    expect(store.pluginNowPlaying()?.summary.id).toBe('homefi');
    stop();
  });

  it('says why when there is no backend yet, instead of an empty silence', async () => {
    invoke.mockRejectedValue('command plugins_list not found');
    await store.refreshPlugins();
    expect(store.pluginsStore.loaded()).toBe(true);
    expect(store.pluginsStore.list()).toEqual([]);
    expect(store.pluginsStore.listError()).toContain('plugins_list');
  });

  it('drops rows it cannot use and never trusts a status word it does not know', async () => {
    invoke.mockResolvedValue([{ id: 'x', name: 'X', type: 'music', status: 'hacked' }, { name: 'no id' }, null]);
    await store.refreshPlugins();
    expect(store.pluginsStore.list()).toHaveLength(1);
    expect(store.pluginsStore.get('x')?.status).toBe('discovered');
  });
});

describe('the Tauri contract (§10.5)', () => {
  it('listens to plugin:presence and plugin:state, then calls plugins_list', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'plugins_list') return Promise.resolve([fixtures.fixtureMusicSummary()]);
      if (cmd === 'plugin_state') return Promise.resolve(fixtures.fixturePlaybackState());
      return Promise.resolve(null);
    });
    const stop = store.installPluginsBridge();
    await settle();
    expect([...handlers.keys()].sort()).toEqual(['plugin:presence', 'plugin:queue', 'plugin:state']);
    expect(invoke).toHaveBeenCalledWith('plugins_list', undefined);
    expect(invoke).toHaveBeenCalledWith('plugin_state', { pluginId: 'homefi' });

    handlers.get('plugin:presence')!({ payload: { pluginId: 'homefi', type: 'music', status: 'absent' } });
    expect(store.pluginsStore.get('homefi')?.status).toBe('absent');
    expect(store.pluginNowPlaying()).toBeNull();
    stop();
    expect(handlers.size).toBe(0);
  });

  it('sends a control as plugin_action(playback.control) with bounded params', async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'plugins_list' ? Promise.resolve([fixtures.fixtureMusicSummary()]) : Promise.resolve(null),
    );
    await store.refreshPlugins();
    invoke.mockClear();
    invoke.mockResolvedValue(fixtures.fixturePlaybackState({ volume: 1 }));
    await store.controlPlugin('homefi', 'volume', 3);
    expect(invoke).toHaveBeenCalledWith('plugin_action', {
      pluginId: 'homefi',
      action: 'playback.control',
      params: { action: 'volume', value: 1 },
    });
    // The returned state is applied without waiting for the event.
    expect(store.pluginPlayback('homefi')?.volume).toBe(1);
  });

  it('records a failed action as a readable error', async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'plugins_list'
        ? Promise.resolve([fixtures.fixtureMusicSummary()])
        : Promise.reject('{"error":"invalid_state","message":"Nothing after this song"}'),
    );
    await store.refreshPlugins();
    await store.controlPlugin('homefi', 'next');
    expect(store.pluginsStore.error('homefi')).toMatchObject({ code: 'invalid_state', message: 'Nothing after this song' });
  });
});

describe('the pill and coexistence (§7.1)', () => {
  it('stamps a plugin when it starts playing, on the counter the other sources use', async () => {
    useFixtures(true);
    await store.refreshPlugins();
    await settle();
    const first = store.pluginSourceCandidate().startedAt;
    expect(first).toBeGreaterThan(0);

    // The in-app player starts later: it takes the pill.
    const unregister = media.registerLocalPlayer('music:panel', { pause: vi.fn(), toggle: vi.fn() });
    media.reportLocalPlayer('music:panel', { playing: true, title: 'x' });
    const local = { present: true, playing: true, startedAt: media.localStartedAt('music:') };
    expect(pickNowPlayingSource({ present: false, playing: false, startedAt: 0 }, local, store.pluginSourceCandidate())).toBe('local');

    // The plugin pauses and plays again: it started later, it takes the pill back.
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: false }) });
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: true }) });
    const again = store.pluginSourceCandidate();
    expect(again.startedAt).toBeGreaterThan(local.startedAt);
    expect(pickNowPlayingSource({ present: false, playing: false, startedAt: 0 }, local, again)).toBe('plugin');
    unregister();
  });

  it('never pauses Astral when the opt-in is off', async () => {
    useFixtures(true);
    await store.refreshPlugins();
    await settle();
    const pause = vi.fn();
    media.registerLocalPlayer('minitv', { pause, toggle: vi.fn() });
    media.reportLocalPlayer('minitv', { playing: true });
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: false }) });
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: true }) });
    expect(pause).not.toHaveBeenCalled();
  });

  it('pauses Astral playback when the plugin starts and the opt-in is on', async () => {
    useFixtures(true);
    await store.refreshPlugins();
    await settle();
    expect(await store.setPluginOption('homefi', store.PAUSE_ASTRAL_VIDEO_OPTION, true)).toBe(true);
    const pause = vi.fn();
    media.registerLocalPlayer('minitv', { pause, toggle: vi.fn() });
    media.reportLocalPlayer('minitv', { playing: true });
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: false }) });
    expect(pause).not.toHaveBeenCalled();
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: true }) });
    expect(pause).toHaveBeenCalledTimes(1);
    // Position ticks while playing are not a new start.
    store.applyPluginState({ pluginId: 'homefi', type: 'music', state: fixtures.fixturePlaybackState({ playing: true, position_s: 50 }) });
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('a non-music plugin never shows a pill', async () => {
    useFixtures(true);
    await store.refreshPlugins();
    store.applyPluginState({ pluginId: 'exporter', type: 'generic', state: fixtures.fixturePlaybackState() });
    expect(store.pluginPlayback('exporter')).toBeNull();
    expect(store.pluginNowPlaying()?.summary.id).toBe('homefi');
  });
});

describe('pairing and revoking through the store', () => {
  it('revoking returns the row to discovered and the pill goes', async () => {
    useFixtures(true);
    await store.refreshPlugins();
    await settle();
    expect(store.pluginNowPlaying()).not.toBeNull();
    expect(await store.revokePlugin('homefi')).toBeNull();
    expect(store.pluginsStore.get('homefi')).toMatchObject({ status: 'discovered', scopes: [], pairedAt: null });
    expect(store.pluginNowPlaying()).toBeNull();
  });

  it('upserts what plugin_pair_complete returns', async () => {
    const b = useFixtures(false);
    await store.refreshPlugins();
    const started = await commands.pluginPairBegin('homefi', ['player:read', 'player:control']);
    const summary = await commands.pluginPairComplete('homefi', started.pairingId, fixtures.FIXTURE_CODE, ['player:read', 'player:control']);
    store.upsertPluginSummary(summary);
    expect(store.pluginsStore.get('homefi')).toMatchObject({ status: 'connected', scopes: ['player:read', 'player:control'] });
    b.dispose();
  });
});
