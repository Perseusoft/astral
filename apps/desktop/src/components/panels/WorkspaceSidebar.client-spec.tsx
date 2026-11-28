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
const dev = await import('../../store/devmcp');
const savedTestsStore = await import('../../store/saved-tests');
import type { DevMcpSettings, DevMcpStatus, StreamingNowPlaying } from '../../lib/commands';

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

describe('keyboard and screen readers', () => {
  const rowButton = (id: string) => host.querySelector<HTMLButtonElement>(`[data-workspace-panel="${id}"] button[data-ws-nav]`)!;

  it('draws a panel row as a real button, so Enter and Space activate it', () => {
    const id = dataStore.spawnBrowserPanel('https://example.com');
    mount();
    const main = rowButton(id);
    expect(main.tagName).toBe('BUTTON');
    expect(main.tabIndex).toBeGreaterThanOrEqual(0);
    // Pressing Enter on a focused <button> fires its click; jsdom does not
    // synthesise that, so this is the activation the key produces.
    const hidden = dataStore.spawnBrowserPanel('https://example.org');
    dataStore.hidePanel(hidden);
    const z = dataStore.panels.find((p) => p.id === hidden)!.zIndex;
    rowButton(hidden).focus();
    expect(document.activeElement).toBe(rowButton(hidden));
    rowButton(hidden).click();
    const after = dataStore.panels.find((p) => p.id === hidden)!;
    expect(after.hidden).toBeFalsy();
    expect(after.zIndex).toBeGreaterThanOrEqual(z);
  });

  it('marks a hidden panel with text, not only a dimmer row', () => {
    const id = dataStore.spawnBrowserPanel('https://example.com');
    dataStore.hidePanel(id);
    mount();
    expect(host.querySelector(`[data-workspace-panel="${id}"]`)!.textContent).toContain('Hidden');
  });

  it('gives each section header aria-expanded and aria-controls, and toggles them', () => {
    dataStore.spawnStreamingPanel('netflix', 'Netflix');
    mount();
    const header = host.querySelector<HTMLButtonElement>('[data-workspace-section="streaming"]')!;
    expect(header.tagName).toBe('BUTTON');
    expect(header.getAttribute('aria-expanded')).toBe('true');
    const region = header.getAttribute('aria-controls')!;
    expect(host.querySelector(`[id="${region}"]`)).not.toBeNull();
    header.click();
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-workspace-panel]')).toBeNull();
  });

  it('keeps the Library collapsed until a row is opened, with no empty hints', () => {
    mount();
    const notes = host.querySelector<HTMLButtonElement>('[data-workspace-notes="note"] button[aria-expanded]')!;
    expect(notes.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).not.toContain('Select text');
    notes.click();
    expect(notes.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Select text → Note');
  });

  it('moves focus with the arrow keys', () => {
    const a = dataStore.spawnBrowserPanel('https://a.example');
    const b = dataStore.spawnBrowserPanel('https://b.example');
    mount();
    rowButton(a).focus();
    rowButton(a).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(rowButton(b));
    rowButton(b).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(rowButton(a));
  });

  it('lists panels flat with one type open, and by type once there are two', () => {
    dataStore.spawnBrowserPanel('https://example.com');
    mount();
    expect(host.querySelector('[data-workspace-group="other"] [data-workspace-section]')).toBeNull();
    dispose?.();
    dispose = undefined;
    dataStore.spawnSynthesisPanel('summarize', [], 'A summary');
    mount();
    expect(host.querySelector('[data-workspace-group="other"] [data-workspace-section="other"]')).not.toBeNull();
    expect(host.querySelector('[data-workspace-group="synthesis"] [data-workspace-section="synthesis"]')).not.toBeNull();
  });

  it('opens the Settings sheet from the footer, with the agent dot only when one is connected', () => {
    mount();
    const seen = vi.fn();
    window.addEventListener('astral:open-settings', seen);
    host.querySelector<HTMLButtonElement>('[data-workspace-settings]')!.click();
    window.removeEventListener('astral:open-settings', seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-workspace-agent-dot]')).toBeNull();
  });

  it('filters the list', () => {
    const a = dataStore.spawnBrowserPanel('https://alpha.example');
    const b = dataStore.spawnBrowserPanel('https://beta.example');
    mount();
    const input = host.querySelector<HTMLInputElement>('[data-workspace-filter]')!;
    input.value = 'zzzz-no-match';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.querySelector(`[data-workspace-panel="${a}"]`)).toBeNull();
    expect(host.querySelector(`[data-workspace-panel="${b}"]`)).toBeNull();
    expect(host.querySelector('[role="status"]')!.textContent).toContain('zzzz-no-match');
  });
});

describe('the TESTS row (#158)', () => {
  const devStatus = (enabled: boolean): DevMcpStatus => ({
    settings: { enabled, scope: 'shared', groups: {} } as unknown as DevMcpSettings,
    listening: enabled,
    platformSupported: true,
    connectCommand: 'astral-mcp',
    clients: [],
    sharedTabs: [],
  });

  beforeEach(() => {
    invoke.mockResolvedValue([]);
  });

  it('is hidden with Developer mode off even with a tests panel and saved tests, and returns when it turns on', () => {
    dev.applyDevMcpStatus(devStatus(true));
    const id = savedTestsStore.openTestsPanel();
    expect(id).not.toBe('');
    dev.applyDevMcpStatus(devStatus(false));
    mount();
    expect(group('tests')).toBeNull();
    expect(dataStore.panels.some((p) => p.kind === 'tests')).toBe(true);
    // Entry points do nothing while off, and do not create a second panel.
    expect(savedTestsStore.openTestsPanel()).toBe('');
    expect(dataStore.panels.filter((p) => p.kind === 'tests')).toHaveLength(1);
    dev.applyDevMcpStatus(devStatus(true));
    expect(group('tests')).not.toBeNull();
    expect(dataStore.panels.some((p) => p.id === id)).toBe(true);
  });

  it('does not open a panel while Developer mode is off', () => {
    dev.applyDevMcpStatus(devStatus(false));
    expect(savedTestsStore.openTestsPanel()).toBe('');
    expect(dataStore.panels.some((p) => p.kind === 'tests')).toBe(false);
  });
});
