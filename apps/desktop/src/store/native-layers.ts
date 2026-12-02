/**
 * Live overlapping browser panels (#166): tell Rust the canvas order of the
 * browser webviews and where each must let Astral's HTML show through.
 *
 * Each browser panel is a native webview above the main webview's DOM. Where
 * the platform can mask one (`browser_layer_caps` → `masks: true`, macOS
 * today), a panel covered by another one is not hidden any more: Rust stacks
 * the webviews in canvas order and cuts out of each the rects of the panels in
 * front of it (their header and chrome) and of the open popups crossing it
 * (`commands/browser_layers.rs`). The page behind keeps running and painting.
 *
 * `BrowserPanelBody` reports where its webview is (`report`), or `null` when it
 * is not on screen. This module watches those surfaces, every panel's frame
 * and stacking, and the popup registry (`store/native-occlusion.ts`), and
 * sends at most one `browser_layer_sync` per animation frame, only when the
 * payload changed. Panel rects are read from the DOM (`[data-panel-id]`) at
 * that frame, the same source the surfaces come from. A trailing sync 250 ms
 * after the last change catches CSS transitions (maximize, snap) whose
 * end state the store already holds but the DOM has not reached.
 *
 * Where `masks` is `false` (Linux, Windows, or before the answer arrives) this
 * module sends nothing and `BrowserPanelBody` keeps its hide-and-placeholder
 * path.
 */

import { invoke } from '@tauri-apps/api/core';
import { createEffect, createRoot, createSignal } from 'solid-js';

import { computeLayers, toRect, type LayerPanel, type LayerSync, type Rect } from '../lib/native-overlap';
import { dataStore } from './data';
import { nativeOcclusion } from './native-occlusion';

const [masks, setMasks] = createSignal(false);
const [surfaces, setSurfaces] = createSignal<ReadonlyMap<string, Rect>>(new Map());

let capsAsked = false;
let started = false;
let disposeRoot: (() => void) | undefined;
let frameQueued = false;
let trailing: ReturnType<typeof setTimeout> | undefined;
let lastSent = '';
/** A `browser_layer_sync` is in flight: the next one waits for it (see `flush`). */
let sending = false;
/** A change came in while one was in flight; send the newest state when it ends. */
let again = false;
/** Bumped by `resetForTests`, so an answer from before it is ignored. */
let epoch = 0;

function askCaps(): void {
  if (capsAsked) return;
  capsAsked = true;
  Promise.resolve()
    .then(() => invoke<{ masks?: boolean } | null>('browser_layer_caps'))
    .then((c) => setMasks(c?.masks === true))
    .catch(() => setMasks(false));
}

function sameRect(a: Rect | undefined, b: Rect): boolean {
  return !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/** The panels as they are on screen now. */
function snapshot(): LayerPanel[] {
  const out: LayerPanel[] = [];
  const live = surfaces();
  for (const p of dataStore.panels) {
    if (p.hidden || p.minimized) continue;
    const el = typeof document !== 'undefined' ? document.querySelector(`[data-panel-id="${p.id}"]`) : null;
    if (!el) continue;
    out.push({ id: p.id, z: p.zIndex, rect: toRect(el.getBoundingClientRect()), surface: live.get(p.id) ?? null });
  }
  return out;
}

/**
 * Compute and send, if anything changed since the last call that went out.
 * One sync is in flight at a time: Rust applies each on the main thread, and
 * two overlapping calls could be applied in the wrong order, leaving an older
 * stacking on screen. A change made meanwhile is sent, as the state it is then,
 * once the answer is in.
 */
function flush(): void {
  if (!masks()) return;
  if (sending) {
    again = true;
    return;
  }
  const payload: LayerSync = computeLayers(snapshot(), nativeOcclusion.popupRects());
  const key = JSON.stringify(payload);
  if (key === lastSent) return;
  lastSent = key;
  sending = true;
  const mine = epoch;
  invoke('browser_layer_sync', { order: payload.order, masks: payload.masks })
    .catch((e) => {
      if (mine !== epoch) return;
      // Send it again on the next change rather than believe it is in place.
      lastSent = '';
      console.warn('[browser] layer sync failed:', e);
    })
    .finally(() => {
      if (mine !== epoch) return;
      sending = false;
      if (again) {
        again = false;
        flush();
      }
    });
}

function schedule(): void {
  if (!frameQueued) {
    frameQueued = true;
    requestAnimationFrame(() => {
      frameQueued = false;
      flush();
    });
  }
  if (trailing !== undefined) clearTimeout(trailing);
  trailing = setTimeout(() => {
    trailing = undefined;
    flush();
  }, 250);
}

function start(): void {
  if (started) return;
  started = true;
  askCaps();
  createRoot((dispose) => {
    disposeRoot = dispose;
    createEffect(() => {
      if (!masks()) return;
      void surfaces();
      void nativeOcclusion.popupRects();
      for (const p of dataStore.panels) {
        void p.x; void p.y; void p.width; void p.height; void p.zIndex; void p.hidden; void p.minimized;
      }
      schedule();
    });
  });
}

export const nativeLayers = {
  /**
   * Whether covered browser panels stay live on this platform. Reactive;
   * `false` until Rust answers. Calling it starts the watcher.
   */
  masks(): boolean {
    start();
    return masks();
  },

  /** Where this panel's webview is on screen (viewport CSS px), or `null` when it is not. */
  report(panelId: string, rect: Rect | null): void {
    start();
    setSurfaces((prev) => {
      if (rect === null) {
        if (!prev.has(panelId)) return prev;
        const next = new Map(prev);
        next.delete(panelId);
        return next;
      }
      if (sameRect(prev.get(panelId), rect)) return prev;
      const next = new Map(prev);
      next.set(panelId, rect);
      return next;
    });
  },

  /** Send now, outside the frame loop. Test seam. */
  flushForTests(): void {
    flush();
  },

  /** Test seam: force the platform answer. */
  setMasksForTests(value: boolean): void {
    capsAsked = true;
    start();
    setMasks(value);
  },

  /** Test seam. */
  resetForTests(): void {
    disposeRoot?.();
    disposeRoot = undefined;
    started = false;
    capsAsked = false;
    frameQueued = false;
    if (trailing !== undefined) clearTimeout(trailing);
    trailing = undefined;
    lastSent = '';
    sending = false;
    again = false;
    epoch++;
    setMasks(false);
    setSurfaces(new Map());
  },
};
