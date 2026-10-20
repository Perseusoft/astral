// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The workspace sidebar's STREAMING section, rendered for real.
 *
 * What it pins: a mounted streaming service is listed under STREAMING and not
 * under OTHER; its row carries the service's brand tile; the service's
 * now-playing (when it is this mounted surface) is the row's secondary line and
 * its indicator toggles playback through `streaming_media_control`; and the
 * section is absent when nothing is mounted. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar');
const { dataStore } = await import('../../store/data');
const { applyStreamingNowPlaying, resetStreamingMediaForTests } = await import('../../store/streaming-media');
import type { StreamingNowPlaying } from '../../lib/commands';

const np = (over: Partial<StreamingNowPlaying> = {}): StreamingNowPlaying => ({
  serviceId: 'crunchyroll',
  serviceName: 'Crunchyroll',
  tabId: 'streaming-app-crunchyroll',
  surface: 'mounted',
  title: 'Episode 1',
  artist: 'Frieren',
  artwork: null,
  playing: true,
  muted: false,
  position: 60,
  duration: 1440,
  live: false,
  hasVideo: true,
  ...over,
});

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dataStore.clear();
  resetStreamingMediaForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

function mount(): void {
  dispose = render(() => <WorkspaceSidebar open onClose={() => {}} />, host);
}

const group = (key: string) => host.querySelector<HTMLElement>(`[data-workspace-group="${key}"]`);
const groupKeys = () =>
  [...host.querySelectorAll<HTMLElement>('[data-workspace-group]')].map((el) => el.dataset.workspaceGroup);

describe('the STREAMING section', () => {
  it('lists streaming panels there, and not under OTHER', () => {
    const web = dataStore.spawnBrowserPanel('https://example.com');
    const cr = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    const tw = dataStore.spawnStreamingPanel('twitch', 'Twitch');
    mount();

    const other = group('other');
    const streaming = group('streaming');
    expect(other).not.toBeNull();
    expect(streaming).not.toBeNull();
    expect(other!.querySelector(`[data-workspace-panel="${web}"]`)).not.toBeNull();
    expect(other!.querySelector(`[data-workspace-panel="${cr}"]`)).toBeNull();
    expect(streaming!.querySelector(`[data-workspace-panel="${cr}"]`)).not.toBeNull();
    expect(streaming!.querySelector(`[data-workspace-panel="${tw}"]`)).not.toBeNull();
    expect(streaming!.querySelector(`[data-workspace-panel="${web}"]`)).toBeNull();
    expect(streaming!.querySelector('[data-workspace-section="streaming"]')!.textContent).toContain('2');
  });

  it('sits right after OTHER', () => {
    dataStore.spawnBrowserPanel('https://example.com');
    dataStore.spawnStreamingPanel('netflix', 'Netflix');
    mount();
    const keys = groupKeys();
    expect(keys.indexOf('streaming')).toBe(keys.indexOf('other') + 1);
  });

  it('is shown on its own when there is no OTHER group', () => {
    dataStore.spawnStreamingPanel('netflix', 'Netflix');
    mount();
    expect(groupKeys()).toEqual(['streaming']);
  });

  it('draws the service brand tile and name instead of the dot', () => {
    const id = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    mount();
    const row = host.querySelector(`[data-workspace-panel="${id}"]`)!;
    expect(row.querySelector('[data-brand-mark="crunchyroll"]')).not.toBeNull();
    expect(row.textContent).toContain('Crunchyroll');
  });

  it('keeps the OTHER row actions: hide/restore and close', () => {
    const id = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    mount();
    const row = () => host.querySelector(`[data-workspace-panel="${id}"]`)!;
    row().querySelector<HTMLButtonElement>('button[aria-label="Hide from canvas"]')!.click();
    expect(dataStore.panels.find((p) => p.id === id)?.hidden).toBe(true);
    row().querySelector<HTMLButtonElement>('button[aria-label="Close permanently"]')!.click();
    expect(dataStore.panels.find((p) => p.id === id)).toBeUndefined();
    expect(group('streaming')).toBeNull();
  });

  it('is absent when no streaming panel is open', () => {
    dataStore.spawnBrowserPanel('https://example.com');
    mount();
    expect(group('streaming')).toBeNull();
    expect(group('other')).not.toBeNull();
  });
});

describe('now playing', () => {
  it('shows the title as the secondary line and toggles via streaming_media_control', async () => {
    const id = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    applyStreamingNowPlaying(np());
    mount();
    const row = host.querySelector(`[data-workspace-panel="${id}"]`)!;
    expect(row.querySelector('[data-workspace-now-playing="crunchyroll"]')!.textContent).toBe('Episode 1 · Frieren');

    const z = dataStore.panels.find((p) => p.id === id)!.zIndex;
    const indicator = row.querySelector<HTMLButtonElement>('[data-workspace-playing]')!;
    expect(indicator.dataset.workspacePlaying).toBe('true');
    indicator.click();
    await Promise.resolve();
    expect(invoke.mock.calls.filter((c) => c[0] === 'streaming_media_control').map((c) => c[1])).toEqual([
      { serviceId: 'crunchyroll', action: 'toggle' },
    ]);
    // The indicator's click stays its own: it does not also run the row's focus.
    expect(dataStore.panels.find((p) => p.id === id)!.zIndex).toBe(z);
  });

  it('follows a pause, and drops the line when playback goes away', () => {
    const id = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    applyStreamingNowPlaying(np());
    mount();
    const row = () => host.querySelector(`[data-workspace-panel="${id}"]`)!;
    applyStreamingNowPlaying(np({ playing: false }));
    expect(row().querySelector<HTMLElement>('[data-workspace-playing]')!.dataset.workspacePlaying).toBe('false');
    applyStreamingNowPlaying(null);
    expect(row().querySelector('[data-workspace-now-playing]')).toBeNull();
    expect(row().querySelector('[data-workspace-playing]')).toBeNull();
  });

  it('only marks the panel of the service that is playing, and not for an app window', () => {
    const cr = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    const tw = dataStore.spawnStreamingPanel('twitch', 'Twitch');
    applyStreamingNowPlaying(np({ serviceId: 'twitch', serviceName: 'Twitch', title: 'Live', artist: '' }));
    mount();
    const row = (id: string) => host.querySelector(`[data-workspace-panel="${id}"]`)!;
    expect(row(cr).querySelector('[data-workspace-now-playing]')).toBeNull();
    expect(row(tw).querySelector('[data-workspace-now-playing]')!.textContent).toBe('Live');

    applyStreamingNowPlaying(np({ surface: 'window', tabId: null }));
    expect(row(cr).querySelector('[data-workspace-now-playing]')).toBeNull();
  });
});
