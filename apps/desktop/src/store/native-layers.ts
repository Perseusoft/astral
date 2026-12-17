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
 * Astral's own shell (#185) is cut out the same way. Elements marked
 * `data-native-shell` (the top bar, both sidebars, the input bar and what rises
 * from it, the chat button, the Mini TV) are measured from the DOM at each
 * frame and sent as holes, and so is everything outside `.astral-canvas-wrap`:
 * the page keeps its full size and stays live under them, instead of being
 * hidden when a sidebar or a notice covers part of it. They are a separate
 * mark from `data-native-occluder` on purpose: that one hides the webview on
 * platforms without masks, and a sidebar must not do that on them.
 *
 * Where `masks` is `false` (Linux, Windows, or before the answer arrives) this
 * module sends nothing and `BrowserPanelBody` keeps its hide-and-placeholder
 * path.
 */

import { invoke } from '@tauri-apps/api/core';
import { createEffect, createRoot, createSignal } from 'solid-js';

import { computeLayers, toRect, type LayerPanel, type LayerSync, type Rect } from '../lib/native-overlap';
import { dataStore } from './data';
import { activeTabOf } from '../lib/browser-tabs';
import { nativeOcclusion } from './native-occlusion';

const [masks, setMasks] = createSignal(false);
const [surfaces, setSurfaces] = createSignal<ReadonlyMap<string, Rect>>(new Map());

/** What the shell surfaces are marked with (see the module note). */
export const SHELL_SELECTOR = '[data-native-shell]';
const CANVAS_SELECTOR = '.astral-canvas-wrap';

/** The canvas area on screen, or `null` before it is laid out. Reactive; used by the panel bodies. */
const [canvasRect, setCanvasRect] = createSignal<Rect | null>(null, {
  equals: (a, b) => (a === null || b === null ? a === b : sameRect(a, b)),
});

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

function measureCanvas(): Rect | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector(CANVAS_SELECTOR);
  if (!el) return null;
  const r = toRect(el.getBoundingClientRect());
  return r.w > 0 && r.h > 0 ? r : null;
}

/** The shell surfaces as they are on screen now. */
function measureShell(): Rect[] {
  if (typeof document === 'undefined') return [];
  const out: Rect[] = [];
  for (const el of document.querySelectorAll(SHELL_SELECTOR)) {
    const r = toRect(el.getBoundingClientRect());
    if (r.w > 0 && r.h > 0) out.push(r);
  }
  return out;
}

/** The panels as they are on screen now. */
function snapshot(): LayerPanel[] {
  const out: LayerPanel[] = [];
  const live = surfaces();
  for (const p of dataStore.panels) {
    if (p.hidden || p.minimized) continue;
    const el = typeof document !== 'undefined' ? document.querySelector(`[data-panel-id="${p.id}"]`) : null;
    if (!el) continue;
    // A browser panel's webview is its shown tab's (#214); the tab id is what Rust stacks.
    const id = p.kind === 'browser' ? activeTabOf(p) : p.id;
    out.push({ id, z: p.zIndex, rect: toRect(el.getBoundingClientRect()), surface: live.get(id) ?? null });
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
  const payload: LayerSync = computeLayers(snapshot(), [...nativeOcclusion.popupRects(), ...measureShell()], measureCanvas());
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

let stopShellWatch: (() => void) | undefined;

/**
 * Re-send when the shell moves. The rects are read from the DOM at flush, so
 * this only has to notice: marked elements and the canvas resizing, a marked
 * element's `style`/`class` changing (the Mini TV is dragged, the sidebar
 * toggles), one entering or leaving the tree, an animation ending, the window
 * resizing.
 */
function watchShell(): void {
  if (typeof document === 'undefined') return;
  const observed = new Set<Element>();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => request(false)) : undefined;
  const attrs = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => request(false)) : undefined;
  let queued = false;
  let wantRescan = false;
  let raf: number | undefined;
  let stopped = false;
  /**
   * One pass per animation frame however many DOM batches arrive (a streamed
   * chat reply mutates the tree constantly): the marked elements are looked up
   * again only when the tree changed, the canvas is measured once.
   */
  function request(tree: boolean): void {
    if (tree) wantRescan = true;
    if (queued || stopped) return;
    queued = true;
    raf = requestAnimationFrame(() => {
      queued = false;
      raf = undefined;
      if (stopped) return;
      if (wantRescan) {
        wantRescan = false;
        rescan();
      }
      setCanvasRect(measureCanvas());
      schedule();
    });
  }
  function rescan(): void {
    const now = new Set<Element>(document.querySelectorAll(SHELL_SELECTOR));
    const canvas = document.querySelector(CANVAS_SELECTOR);
    if (canvas) now.add(canvas);
    for (const el of now) {
      if (observed.has(el)) continue;
      observed.add(el);
      ro?.observe(el);
      attrs?.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    for (const el of [...observed]) {
      if (!now.has(el)) {
        observed.delete(el);
        ro?.unobserve(el);
      }
    }
  }
  // Shell nodes appear and go with the tree: childList only, no attributes, no
  // text. A batch that adds or removes nothing marked (or inside a marked
  // subtree) costs one filter and no layout.
  const tree =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
          for (const r of records) {
            for (const n of [...r.addedNodes, ...r.removedNodes]) {
              if (n instanceof Element && (n.matches(SHELL_SELECTOR) || n.matches(CANVAS_SELECTOR) || n.querySelector(`${SHELL_SELECTOR},${CANVAS_SELECTOR}`))) {
                request(true);
                return;
              }
            }
          }
        })
      : undefined;
  tree?.observe(document.body, { childList: true, subtree: true });
  const onEnd = (e: Event) => {
    if (e.target instanceof Element && (e.target.matches(SHELL_SELECTOR) || e.target.matches(CANVAS_SELECTOR))) request(false);
  };
  const onResize = () => request(false);
  document.addEventListener('animationend', onEnd, true);
  document.addEventListener('transitionend', onEnd, true);
  window.addEventListener('resize', onResize);
  request(true);
  stopShellWatch = () => {
    stopped = true;
    if (raf !== undefined) cancelAnimationFrame(raf);
    ro?.disconnect();
    attrs?.disconnect();
    tree?.disconnect();
    document.removeEventListener('animationend', onEnd, true);
    document.removeEventListener('transitionend', onEnd, true);
    window.removeEventListener('resize', onResize);
  };
}

function start(): void {
  if (started) return;
  started = true;
  askCaps();
  createRoot((dispose) => {
    disposeRoot = dispose;
    // Watching the shell costs a rescan and a layout read per frame of DOM
    // activity: only where the platform masks, and only once it said so.
    createEffect(() => {
      if (masks() && !stopShellWatch) watchShell();
    });
    createEffect(() => {
      if (!masks()) return;
      void surfaces();
      void nativeOcclusion.popupRects();
      for (const p of dataStore.panels) {
        void p.x; void p.y; void p.width; void p.height; void p.zIndex; void p.hidden; void p.minimized; void p.activeTabId;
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

  /** The canvas area on screen (viewport CSS px), `null` until laid out. Reactive. */
  canvas(): Rect | null {
    start();
    return canvasRect();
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

  /**
   * What must show through a webview placed at `bounds` for this panel, measured
   * now: sent with `browser_tab_set_bounds` so the move and its holes land in one
   * native update. `undefined` where the platform does not mask.
   */
  holesFor(panelId: string, bounds: Rect): Rect[] | undefined {
    if (!masks()) return undefined;
    const panels = snapshot().map((p) => (p.id === panelId ? { ...p, surface: bounds } : p));
    if (!panels.some((p) => p.id === panelId)) return undefined;
    return computeLayers(panels, [...nativeOcclusion.popupRects(), ...measureShell()], measureCanvas()).masks[panelId];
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
    stopShellWatch?.();
    stopShellWatch = undefined;
    setCanvasRect(null);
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
