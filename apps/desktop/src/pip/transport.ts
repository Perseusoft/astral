/**
 * The Tauri wiring behind {@link PlaybackTransport} and the PiP window itself.
 *
 * Everything in this file is adapter: no decisions are made here, because the
 * decisions live in `pip.rs` (who may play) and `playback-surface.ts` (when to
 * ask). Keeping it separate is what lets both of those be tested without Tauri.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  ClaimResult,
  PlaybackTransport,
  Surface,
  YieldRequest,
} from './playback-surface';
import type { PlaybackSnapshot } from '../lib/playback-handoff';

/**
 * Bridge a Tauri event to a synchronous-looking subscribe.
 *
 * `listen` is async, which means there is a window between calling it and the
 * listener being live. The unsubscribe returned here is safe to call inside
 * that window — it sets a flag the resolved unlisten respects — so a component
 * that mounts and immediately unmounts does not leak a listener.
 */
function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<T>(event, (e) => {
    if (!disposed) handler(e.payload);
  }).then((fn) => {
    if (disposed) {
      fn();
      return;
    }
    unlisten = fn;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** The real transport: Tauri commands and events. */
export function tauriPlaybackTransport(surface: Surface): PlaybackTransport {
  return {
    claim: (s) => invoke<ClaimResult>('playback_claim', { surface: s }),
    confirmYield: (s, generation) =>
      invoke<void>('playback_yielded', { surface: s, generation }),
    release: (s) => invoke<void>('playback_release', { surface: s }),
    // Rust emits to a specific webview, so a window only ever hears its own.
    // The `surface` argument is kept for symmetry and for the assertion below.
    onYieldRequest: (listener) =>
      subscribe<YieldRequest>('playback:yield', (payload) => {
        // Rust addresses the event at the losing webview; `to` is the surface
        // that will get playback next, which is never this one.
        if (payload.to !== surface) listener(payload);
      }),
    onGranted: (listener) => subscribe<unknown>('playback:granted', () => listener()),
  };
}

// ── Driving the window, from either side ─────────────────────────────────────

/** Open the PiP window, handing it a snapshot to resume from. */
export const openPipWindow = (snapshot: PlaybackSnapshot | null): Promise<void> =>
  invoke<void>('pip_open', { snapshot });

/** Close the PiP window. Ownership returns to the main window via Rust. */
export const closePipWindow = (): Promise<void> => invoke<void>('pip_close');

export const isPipWindowOpen = (): Promise<boolean> => invoke<boolean>('pip_is_open');

/**
 * Take the snapshot left for this window, consuming it.
 *
 * Consuming matters: a webview reload must not resume from a playhead that is
 * now minutes stale.
 */
export const takeHandoff = (): Promise<unknown> => invoke<unknown>('pip_handoff_take');

/** Leave a snapshot for the other window — the PiP window does this as it closes. */
export const putHandoff = (snapshot: PlaybackSnapshot): Promise<void> =>
  invoke<void>('pip_handoff_put', { snapshot });

/** Tell Rust the video's real shape, so the window is held to it. */
export const setPipAspect = (ratio: number): Promise<void> =>
  invoke<void>('pip_set_aspect', { ratio });

/**
 * The PiP window went away, by any route.
 *
 * The main window listens for this to swap its "playing in Picture-in-Picture"
 * placeholder back for a real player. Ownership has already returned to the
 * main window by the time this fires — Rust does that unconditionally — so this
 * is a UI signal, not a permission one.
 */
export const onPipClosed = (listener: () => void): (() => void) =>
  subscribe<unknown>('pip:closed', () => listener());
