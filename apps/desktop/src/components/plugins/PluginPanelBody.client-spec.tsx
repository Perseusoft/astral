// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * A plugin's panel and Settings → Plugins, rendered for real against the
 * in-memory fixture broker (`lib/plugin-fixtures.ts`), which speaks §10.5.
 *
 * What it pins: the music panel offers only the tabs the manifest backs, a
 * library row's "Play next" is `queue.add { item_id, next: true }`, a closed
 * app reads "not open · Open <app>" rather than an error, the `generic` floor
 * turns `body_params` into a form whose POST asks first, and the settings row
 * shows type badge, state and the right buttons.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.reject('no tauri in this test')) }));

const { PluginPanelBody } = await import('./PluginPanelBody');
const { default: PluginsSettings } = await import('../settings/PluginsSettings');
const store = await import('../../store/plugins');
const commands = await import('../../lib/commands');
const fixtures = await import('../../lib/plugin-fixtures');
const { setLanguage } = await import('../../store/language');
const { setRendererTranslator } = await import('@astral/uadp-renderer');
const { t } = await import('../../i18n');
import type { PluginBackend } from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let backend: ReturnType<typeof fixtures.createFixtureBackend>;
let spy: ReturnType<typeof vi.fn>;

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
const actionCalls = () =>
  spy.mock.calls.filter((c) => c[0] === 'plugin_action').map((c) => ({ action: (c[1] as { action: string }).action, params: (c[1] as { params: unknown }).params }));

beforeEach(async () => {
  setLanguage('en');
  setRendererTranslator(t);
  store.resetPluginsForTests();
  backend = fixtures.createFixtureBackend({ paired: true });
  spy = vi.fn((cmd: string, args?: Record<string, unknown>) => backend.invoke(cmd, args));
  commands.setPluginBackend({ invoke: spy as unknown as PluginBackend['invoke'], listen: backend.listen });
  await store.refreshPlugins();
  await settle();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  backend.dispose();
  commands.setPluginBackend(null);
});

describe('music panel', () => {
  it('shows now playing with the queue, and the tabs the manifest backs', async () => {
    dispose = render(() => <PluginPanelBody pluginId="homefi" />, host);
    await settle();
    expect([...host.querySelectorAll('[data-plugin-tab]')].map((b) => b.getAttribute('data-plugin-tab'))).toEqual([
      'now',
      'library',
      'playlists',
      'search',
    ]);
    expect(q('[data-music-title]', host)?.textContent).toBe('Flowers');
    expect(host.querySelectorAll('[data-track-list="queue"] [data-track-row]').length).toBe(4);
  });

  it('library pages with the cursor and "Play next" queues the item next', async () => {
    dispose = render(() => <PluginPanelBody pluginId="homefi" />, host);
    await settle();
    q<HTMLButtonElement>('[data-plugin-tab="library"]', host)!.click();
    await settle();
    expect(host.querySelectorAll('[data-track-list="library"] [data-track-row]').length).toBe(5);
    q<HTMLButtonElement>('[data-load-more]', host)!.click();
    await settle();
    expect(host.querySelectorAll('[data-track-list="library"] [data-track-row]').length).toBe(10);
    expect(actionCalls().filter((c) => c.action === 'library.list').map((c) => c.params)).toEqual([{}, { cursor: '5' }]);

    q<HTMLButtonElement>('[data-track-row="trk_1003"] [data-row-action="play_next"]', host)!.click();
    await settle();
    expect(actionCalls()).toContainEqual({ action: 'queue.add', params: { item_id: 'trk_1003', next: true } });
  });

  it('"Play" on a library row is queue.add next + next (SDK C10), and the queue follows', async () => {
    dispose = render(() => <PluginPanelBody pluginId="homefi" />, host);
    await settle();
    q<HTMLButtonElement>('[data-plugin-tab="library"]', host)!.click();
    await settle();
    q<HTMLButtonElement>('[data-track-row="trk_1004"] [data-row-action="play"]', host)!.click();
    await settle();
    expect(actionCalls().slice(-2)).toEqual([
      { action: 'queue.add', params: { item_id: 'trk_1004', next: true } },
      { action: 'playback.control', params: { action: 'next' } },
    ]);
    expect(store.pluginPlayback('homefi')?.item?.id).toBe('trk_1004');
    q<HTMLButtonElement>('[data-plugin-tab="now"]', host)!.click();
    await settle();
    // Only what comes after the current song.
    expect([...host.querySelectorAll('[data-track-list="queue"] [data-track-row]')].map((r) => r.getAttribute('data-track-row'))).toEqual([
      'trk_1001', 'trk_1002', 'trk_1003', 'trk_1004',
    ]);
  });

  it('without the queue:write scope, rows offer no play buttons', async () => {
    store.upsertPluginSummary(fixtures.fixtureMusicSummary({ scopes: ['player:read', 'player:control', 'library:read'] }));
    dispose = render(() => <PluginPanelBody pluginId="homefi" />, host);
    await settle();
    q<HTMLButtonElement>('[data-plugin-tab="library"]', host)!.click();
    await settle();
    expect(host.querySelectorAll('[data-track-list="library"] [data-track-row]').length).toBe(5);
    expect(host.querySelector('[data-row-action]')).toBeNull();
  });

  it('a closed app is "not open · Open <app>", not an error', async () => {
    store.applyPluginPresence({ pluginId: 'homefi', type: 'music', status: 'absent' });
    dispose = render(() => <PluginPanelBody pluginId="homefi" />, host);
    await settle();
    expect(q('[data-plugin-not-connected]', host)?.getAttribute('data-plugin-not-connected')).toBe('absent');
    expect(host.textContent).toContain('HomeFi is not open.');
    q<HTMLButtonElement>('[data-plugin-launch]', host)!.click();
    await settle();
    expect(spy.mock.calls.filter((c) => c[0] === 'plugin_launch')).toEqual([['plugin_launch', { pluginId: 'homefi' }]]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('generic floor', () => {
  it('turns body_params into a form, and a POST asks before it runs', async () => {
    dispose = render(() => <PluginPanelBody pluginId="exporter" />, host);
    await settle();
    const form = q('[data-generic-form="export.run"]', host)!;
    expect(form).not.toBeNull();

    // Missing required fields are named, nothing is sent.
    q<HTMLButtonElement>('[data-generic-run]', form)!.click();
    await settle();
    expect(form.textContent).toContain('Required: format, path');
    expect(actionCalls()).toEqual([]);

    const select = q<HTMLSelectElement>('[data-field="format"]', form)!;
    select.value = 'html';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const path = q<HTMLInputElement>('[data-field="path"]', form)!;
    path.value = '/tmp/out';
    path.dispatchEvent(new InputEvent('input', { bubbles: true }));
    q<HTMLButtonElement>('[data-generic-run]', form)!.click();
    await settle();
    expect(q('[data-generic-confirm]', form)).not.toBeNull();
    expect(actionCalls()).toEqual([]);

    q<HTMLButtonElement>('[data-generic-confirm-yes]', form)!.click();
    await settle();
    expect(actionCalls()).toEqual([{ action: 'export.run', params: { format: 'html', path: '/tmp/out' } }]);
    expect(q('[data-generic-result] [data-uadp-type]', form)).not.toBeNull();
  });

  it('a GET form runs without asking', async () => {
    dispose = render(() => <PluginPanelBody pluginId="exporter" />, host);
    await settle();
    const form = q('[data-generic-form="export.list"]', host)!;
    q<HTMLButtonElement>('[data-generic-run]', form)!.click();
    await settle();
    expect(q('[data-generic-confirm]', form)).toBeNull();
    expect(actionCalls()).toEqual([{ action: 'export.list', params: {} }]);
  });

  it('a form Rust says is not granted is disabled and names the scope', async () => {
    const ex = fixtures.fixtureGenericSummary();
    store.upsertPluginSummary(fixtures.withGrants(ex, ['export:read']));
    dispose = render(() => <PluginPanelBody pluginId="exporter" />, host);
    await settle();
    const form = q('[data-generic-form="export.run"]', host)!;
    expect(q<HTMLButtonElement>('[data-generic-run]', form)!.disabled).toBe(true);
    expect(q('[data-generic-not-granted]', form)?.textContent).toContain('export:write');
    q<HTMLButtonElement>('[data-generic-run]', form)!.click();
    await settle();
    expect(actionCalls()).toEqual([]);
    expect(q<HTMLButtonElement>('[data-generic-run]', q('[data-generic-form="export.list"]', host)!)!.disabled).toBe(false);
  });
});

describe('Settings → Plugins', () => {
  it('lists each plugin with its type badge, state and the buttons that state allows', async () => {
    // Unpaired on the broker's side, so the settings' own refresh agrees.
    await backend.invoke('plugin_revoke', { pluginId: 'homefi' });
    dispose = render(() => <PluginsSettings />, host);
    await settle();
    const homefi = q('[data-plugin-row="homefi"]', host)!;
    expect(q('[data-plugin-type-badge]', homefi)?.textContent).toBe('Music');
    expect(q('[data-plugin-status]', homefi)?.getAttribute('data-plugin-status')).toBe('discovered');
    expect(q('[data-plugin-pair-open]', homefi)).not.toBeNull();
    expect(q('[data-plugin-disconnect]', homefi)).toBeNull();

    const tasker = q('[data-plugin-row="tasker"]', host)!;
    expect(q('[data-plugin-status]', tasker)?.textContent).toContain('Not open');
    expect(q('[data-plugin-launch]', tasker)?.textContent).toBe('Open Tasker');

    q<HTMLButtonElement>('[data-plugin-pair-open]', homefi)!.click();
    await settle();
    expect(document.querySelector('[data-plugin-pair="homefi"]')).not.toBeNull();
  });

  it('disconnect asks first, then revokes; the pause-video opt-in is off by default and sets the option', async () => {
    dispose = render(() => <PluginsSettings />, host);
    await settle();
    const row = () => q('[data-plugin-row="homefi"]', host)!;
    const pause = q<HTMLInputElement>('[data-plugin-pause-video]', row())!;
    expect(pause.checked).toBe(false);
    pause.checked = true;
    pause.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(spy.mock.calls.filter((c) => c[0] === 'plugin_set_option')).toEqual([
      ['plugin_set_option', { pluginId: 'homefi', key: 'pauseAstralVideo', value: true }],
    ]);

    q<HTMLButtonElement>('[data-plugin-disconnect]', row())!.click();
    await settle();
    expect(spy.mock.calls.some((c) => c[0] === 'plugin_revoke')).toBe(false);
    q<HTMLButtonElement>('[data-plugin-confirm-yes]', row())!.click();
    await settle();
    expect(spy.mock.calls.filter((c) => c[0] === 'plugin_revoke')).toEqual([['plugin_revoke', { pluginId: 'homefi' }]]);
    expect(q('[data-plugin-status]', row())?.getAttribute('data-plugin-status')).toBe('discovered');
  });
});
