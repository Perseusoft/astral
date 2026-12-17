/**
 * Page zoom for browser tabs: the step ladder, the keyboard shortcuts and the
 * per-origin memory. Pure logic; the store (`store/browser-zoom.ts`) applies it.
 */

import { activeTabOf, findPanelOfTab, type TabbedPanelLike } from './browser-tabs';

export type ZoomAction = 'in' | 'out' | 'reset';

/** Chrome's zoom levels. */
export const ZOOM_STEPS: readonly number[] = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
];

export const ZOOM_MIN = ZOOM_STEPS[0]!;
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

const EPS = 0.001;

/** The factor after one step in the given direction (`reset` is 1). Stays at the ends. */
export function stepZoom(current: number, action: ZoomAction): number {
  if (action === 'reset') return 1;
  if (action === 'in') return ZOOM_STEPS.find((s) => s > current + EPS) ?? ZOOM_MAX;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i]! < current - EPS) return ZOOM_STEPS[i]!;
  }
  return ZOOM_MIN;
}

export function clampZoom(factor: number): number {
  if (!Number.isFinite(factor)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, factor));
}

/** The percentage shown to the user, e.g. 1.1 -> 110. */
export function zoomPercent(factor: number): number {
  return Math.round(factor * 100);
}

/** Cmd/Ctrl + `=`/`+` (in), `-` (out), `0` (reset). No Alt. */
export function zoomActionForKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
): ZoomAction | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (e.key === '=' || e.key === '+') return 'in';
  if (e.key === '-' || e.key === '_') return 'out';
  if (e.key === '0') return 'reset';
  return null;
}

/** The origin a zoom is remembered under, or null for pages that have none. */
export function zoomOriginOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const ZOOM_STORAGE_KEY = 'astral:browser-zoom:v1';

type ZoomMap = Record<string, number>;

function readAll(storage: Pick<Storage, 'getItem'>): ZoomMap {
  try {
    const raw = storage.getItem(ZOOM_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ZoomMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = clampZoom(v);
    }
    return out;
  } catch {
    return {};
  }
}

/** The remembered zoom for the origin of `url`, or 1. */
export function loadZoomFor(url: string, storage: Pick<Storage, 'getItem'> = localStorage): number {
  const origin = zoomOriginOf(url);
  if (!origin) return 1;
  return readAll(storage)[origin] ?? 1;
}

/** Remember `factor` for the origin of `url`; 1 removes the entry. Storage failures are ignored. */
export function saveZoomFor(
  url: string,
  factor: number,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): void {
  const origin = zoomOriginOf(url);
  if (!origin) return;
  try {
    const all = readAll(storage);
    if (Math.abs(factor - 1) < EPS) delete all[origin];
    else all[origin] = clampZoom(factor);
    storage.setItem(ZOOM_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Private mode or a full disk: the zoom still applies, it just is not remembered.
  }
}

/**
 * Which browser panel a zoom shortcut acts on: the one whose chrome or page
 * the user last used (`focusedId`), provided it is still open and visible.
 * Never "the frontmost one": a panel the user is not looking at must not zoom.
 */
export function resolveZoomTarget(
  focusedId: string | null,
  panels: readonly (TabbedPanelLike & { hidden?: boolean; minimized: boolean })[],
): string | null {
  if (!focusedId) return null;
  // `focusedId` is a tab; with tabs (#214) the panel's shown tab is the one
  // acted on (the user may have switched tabs since).
  const p = findPanelOfTab(panels, focusedId);
  return p && !p.hidden && !p.minimized ? activeTabOf(p) : null;
}

/** Index in `ZOOM_STEPS` of the step nearest to `factor`. */
export function nearestZoomIndex(factor: number): number {
  let best = 0;
  for (let i = 1; i < ZOOM_STEPS.length; i++) {
    if (Math.abs(ZOOM_STEPS[i]! - factor) < Math.abs(ZOOM_STEPS[best]! - factor)) best = i;
  }
  return best;
}

/** Pixels of horizontal drag that move the dial by one step. */
export const ZOOM_DRAG_PX_PER_STEP = 14;

/**
 * The zoom a horizontal drag of `dx` px lands on, starting from `startFactor`:
 * always one of `ZOOM_STEPS` (the ones the shortcuts use), so inside the range
 * Rust clamps to. Dragging right zooms in.
 */
export function zoomFromDrag(startFactor: number, dx: number, pxPerStep = ZOOM_DRAG_PX_PER_STEP): number {
  const i = nearestZoomIndex(startFactor) + Math.round(dx / pxPerStep);
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, i))]!;
}
