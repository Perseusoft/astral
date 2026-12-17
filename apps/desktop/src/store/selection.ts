import { createStore } from 'solid-js/store';
import { createSignal } from 'solid-js';
import type { DataItem } from './data';

/** When true, the CanvasActionBar hides (e.g. selection popover is open). */
export const [actionBarHidden, setActionBarHidden] = createSignal(false);

/**
 * ID of the panel currently being dragged by the user.
 * Set by FloatingPanel on mousedown-drag-start; cleared on mouseup.
 * Other panels read this to show a "drop to merge" affordance.
 */
export const [draggingPanelId, setDraggingPanelId] = createSignal<string | null>(null);
/**
 * The panel under the pointer while another panel is dragged: the drop target (#214). Found by geometry, not by
 * mouseenter: the pointer is over the dragged panel itself, and a page's native webview never reports HTML events.
 */
export const [panelDropTargetId, setPanelDropTargetId] = createSignal<string | null>(null);

/**
 * ID of the panel currently being resized by the user.
 * Used by BrowserPanelBody to keep the native webview bounds in sync
 * during resize via a rAF loop (ResizeObserver doesn't fire on every frame).
 */
export const [resizingPanelId, setResizingPanelId] = createSignal<string | null>(null);

/**
 * Panels whose exit animation (close to sidebar, minimize) has started and
 * not finished. A native webview cannot follow the panel's CSS motion, so
 * BrowserPanelBody hides the page as soon as its panel is in here instead of
 * leaving it at the last rect until the animation ends.
 */
const [exitingPanels, setExitingPanels] = createSignal<ReadonlySet<string>>(new Set());
export const isPanelExiting = (id: string): boolean => exitingPanels().has(id);
export function beginPanelExit(id: string): void {
  if (exitingPanels().has(id)) return;
  setExitingPanels(new Set([...exitingPanels(), id]));
}
export function endPanelExit(id: string): void {
  if (!exitingPanels().has(id)) return;
  const next = new Set(exitingPanels());
  next.delete(id);
  setExitingPanels(next);
}

/**
 * Global multi-panel selection. Users pick items across any open panel
 * (articles, videos, posts…) to feed agentic actions like summarize,
 * compare, join, or speech. Panels remain independent — selection is the
 * only shared state.
 */

export interface SelectedRef {
  itemId: string;
  panelId: string;
  item: DataItem;
}

interface SelectionState {
  items: SelectedRef[];
}

function createSelectionStore() {
  const [state, setState] = createStore<SelectionState>({ items: [] });

  function isSelected(itemId: string): boolean {
    return state.items.some(s => s.itemId === itemId);
  }

  function toggle(panelId: string, item: DataItem) {
    if (isSelected(item.id)) {
      setState('items', prev => prev.filter(s => s.itemId !== item.id));
    } else {
      setState('items', prev => [...prev, { itemId: item.id, panelId, item }]);
    }
  }

  function clear() { setState('items', []); }

  return {
    get items() { return state.items; },
    get count() { return state.items.length; },
    isSelected,
    toggle,
    clear,
  };
}

export const selectionStore = createSelectionStore();
