// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

/**
 * `useBrowserBlocker` with `maskable` (#185): a bounded popover does not pause
 * the browser panels where the platform masks them, and blocks as ever where it
 * does not. Runs under `apps/desktop/vitest.solid.config.ts`.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: () => Promise.resolve({ masks: false }) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { browserOverlays, useBrowserBlocker } = await import('./browser');
const { nativeLayers } = await import('./native-layers');

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  nativeLayers.resetForTests();
});

function mount(maskable: boolean | undefined) {
  createRoot((d) => {
    dispose = d;
    useBrowserBlocker('test-popover', () => true, maskable === undefined ? undefined : { maskable });
  });
}

describe('useBrowserBlocker maskable', () => {
  it('does not block when the platform masks native webviews', () => {
    nativeLayers.setMasksForTests(true);
    mount(true);
    expect(browserOverlays.isBlocked()).toBe(false);
  });

  it('blocks when the platform does not mask', () => {
    nativeLayers.setMasksForTests(false);
    mount(true);
    expect(browserOverlays.isBlocked()).toBe(true);
  });

  it('always blocks a blocker that is not maskable', () => {
    nativeLayers.setMasksForTests(true);
    mount(undefined);
    expect(browserOverlays.isBlocked()).toBe(true);
  });
});
