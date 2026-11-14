/**
 * Popups versus native webviews — hide only the webviews a popup actually covers.
 *
 * ## The problem
 *
 * Browser and streaming panels are native child WKWebViews positioned over a
 * placeholder div. A native view always draws above the main webview's DOM,
 * so a menu opened from such a panel's header (the arrangement menu, say) is
 * drawn *under* the panel's own page and cut off. z-index cannot help.
 *
 * `useBrowserBlocker` (store/browser.ts) is the answer for full-screen sheets:
 * every native webview goes off-screen while the sheet is up. For a 236px menu
 * that is too blunt — opening it should not blank a film playing on the other
 * side of the canvas.
 *
 * ## What this module does
 *
 * Two registries and a watcher:
 *
 *  - **Surfaces.** Each native-webview panel body reports the rect it wants on
 *    screen (`reportSurface`), or `null` when it is hidden for its own reasons
 *    (minimized, occluded by a higher panel, clipped, full blocker). Placement
 *    reads these to open a popup somewhere clear.
 *  - **Popups.** Each open popup's measured rect (`coverPopup`). Panel bodies
 *    read `popupRects()` reactively and hide themselves while their rect
 *    intersects one, then resync — which restores them — when it goes.
 *  - **The watcher** (`watchNativeOccluders`, installed once by `App`) finds
 *    popups by themselves: any `position: fixed` element with
 *    `role="menu" | "listbox" | "dialog" | "alertdialog"`, or any element
 *    carrying `data-native-occluder`, is tracked from the moment it enters the
 *    DOM until it leaves. A future menu that uses the right role gets this for
 *    free. `data-native-occluder="off"` opts an element out.
 *
 *    Tooltips (`role="tooltip"`, astral-ui's `TooltipLayer`) are deliberately
 *    not in the list: they appear on hover, so hiding a playing webview every
 *    time the pointer rests on a header button would make the player blink.
 *
 * ## The streaming mini-popover
 *
 * The now-playing popover moves a service's own webview into its video box
 * (`streaming_media_mini_enter`). That rect is reported here as a surface so
 * placement avoids it. It is never hidden by a popup from this side: Rust's
 * `defer_if_mini` turns every `browser_tab_hide` / `set_bounds` for a webview in
 * mini mode into "where to go back to", so the popover's video stays where it
 * is whatever a panel body asks.
 */

import { createSignal, onCleanup, onMount } from 'solid-js';

import { intersects, toRect, type Rect } from '../lib/native-overlap';

/* ── Surfaces ──────────────────────────────────────────────────────────── */

const [surfaces, setSurfaces] = createSignal<ReadonlyMap<string, Rect>>(new Map());

function sameRect(a: Rect | undefined, b: Rect): boolean {
  return !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/* ── Popups ────────────────────────────────────────────────────────────── */

const [popups, setPopups] = createSignal<ReadonlyMap<string, Rect>>(new Map());

let nextId = 0;

export const nativeOcclusion = {
  /** Where a native webview wants to be, or `null` when it is not on screen. */
  reportSurface(id: string, rect: Rect | null): void {
    setSurfaces((prev) => {
      if (rect === null) {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      }
      if (sameRect(prev.get(id), rect)) return prev;
      const next = new Map(prev);
      next.set(id, rect);
      return next;
    });
  },

  /** The native webview rects on screen. Reactive. */
  surfaceRects(): Rect[] {
    return [...surfaces().values()];
  },

  coverPopup(id: string, rect: Rect): void {
    setPopups((prev) => {
      if (sameRect(prev.get(id), rect)) return prev;
      const next = new Map(prev);
      next.set(id, rect);
      return next;
    });
  },

  uncoverPopup(id: string): void {
    setPopups((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  },

  /** The open popups' rects. Reactive — panel bodies resync when it changes. */
  popupRects(): Rect[] {
    return [...popups().values()];
  },

  /** Does any open popup cross `rect`? */
  overlapsPopup(rect: Rect): boolean {
    for (const p of popups().values()) if (intersects(p, rect)) return true;
    return false;
  },

  /** Id of the first open popup crossing `rect`, or `null`. */
  overlappingPopupId(rect: Rect): string | null {
    for (const [id, p] of popups()) if (intersects(p, rect)) return id;
    return null;
  },

  /** Test seam. */
  resetForTests(): void {
    setSurfaces(new Map());
    setPopups(new Map());
  },
};

/* ── Tracking one popup element ────────────────────────────────────────── */

/**
 * Elements that are still being positioned. A popup that measures itself before
 * choosing where to open (the arrangement menu) sets `data-native-placing` for
 * that one frame, so the webview under its provisional spot is not hidden and
 * immediately shown again.
 */
const PLACING_ATTR = 'data-native-placing';

/**
 * Register `node` as a popup for as long as it is in the DOM.
 *
 * Re-measured on: the first frame, its own size changes (ResizeObserver), any
 * change to its `style`/`class`/placing attribute (it moved), the end of its
 * own enter animation (a popover that slides in is measured at the slide's
 * first frame otherwise), and window resize. Returns a disposer; also disposes
 * itself when it notices `node` has left the document.
 */
export function occludeNativeViews(node: HTMLElement, id = `popup-${++nextId}`): () => void {
  let disposed = false;
  let ro: ResizeObserver | undefined;
  let mo: MutationObserver | undefined;

  const measure = () => {
    if (disposed) return;
    if (!node.isConnected) {
      dispose();
      return;
    }
    if (node.hasAttribute(PLACING_ATTR)) {
      nativeOcclusion.uncoverPopup(id);
      return;
    }
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      nativeOcclusion.uncoverPopup(id);
      return;
    }
    nativeOcclusion.coverPopup(id, toRect(r));
  };

  const onAnimationEnd = (e: Event) => {
    if (e.target === node) measure();
  };

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    ro?.disconnect();
    mo?.disconnect();
    node.removeEventListener('animationend', onAnimationEnd);
    node.removeEventListener('transitionend', onAnimationEnd);
    if (typeof window !== 'undefined') window.removeEventListener('resize', measure);
    nativeOcclusion.uncoverPopup(id);
    tracked.delete(node);
  }

  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => measure());
    ro.observe(node);
  }
  if (typeof MutationObserver !== 'undefined') {
    mo = new MutationObserver(() => measure());
    mo.observe(node, { attributes: true, attributeFilter: ['style', 'class', PLACING_ATTR] });
  }
  node.addEventListener('animationend', onAnimationEnd);
  node.addEventListener('transitionend', onAnimationEnd);
  if (typeof window !== 'undefined') window.addEventListener('resize', measure);

  // Synchronously if already laid out (cheap, and lets a panel hide before the
  // popup's first paint), and again next frame in case it was not.
  if (node.isConnected) measure();
  requestAnimationFrame(measure);

  tracked.set(node, dispose);
  return dispose;
}

/* ── The watcher ───────────────────────────────────────────────────────── */

/** What counts as a popup without asking. See the module note. */
export const OCCLUDER_SELECTOR =
  '[data-native-occluder], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

const tracked = new Map<HTMLElement, () => void>();

function qualifies(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const flag = el.getAttribute('data-native-occluder');
  if (flag === 'off') return false;
  if (flag !== null) return true;
  // Role alone is not enough: a `role="dialog"` laid out *inside* a panel is
  // part of that panel, not something floating above other panels. Only an
  // element positioned against the viewport can end up over a native webview
  // that belongs to some other panel.
  return getComputedStyle(el).position === 'fixed';
}

function scan(root: Element): void {
  const candidates: Element[] = root.matches(OCCLUDER_SELECTOR) ? [root] : [];
  candidates.push(...root.querySelectorAll(OCCLUDER_SELECTOR));
  for (const el of candidates) {
    if (!tracked.has(el as HTMLElement) && qualifies(el)) occludeNativeViews(el);
  }
}

/**
 * Track every popup under `root` from now on. Returns a disposer that stops
 * watching and releases everything it tracked.
 */
export function watchNativeOccluders(root: HTMLElement = document.body): () => void {
  scan(root);
  const mo = new MutationObserver((records) => {
    for (const rec of records) {
      rec.addedNodes.forEach((n) => {
        if (n instanceof Element) scan(n);
      });
      if (rec.removedNodes.length > 0) {
        for (const [el, dispose] of [...tracked]) if (!el.isConnected) dispose();
      }
      // A role or a flag added to an element already in the tree.
      if (rec.type === 'attributes' && rec.target instanceof Element) scan(rec.target);
    }
  });
  mo.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['role', 'data-native-occluder'],
  });
  return () => {
    mo.disconnect();
    for (const dispose of [...tracked.values()]) dispose();
  };
}

/** `watchNativeOccluders` for the lifetime of the calling component. */
export function useNativeOccluderWatch(): void {
  onMount(() => {
    const stop = watchNativeOccluders();
    onCleanup(stop);
  });
}

export { PLACING_ATTR as NATIVE_PLACING_ATTR };
