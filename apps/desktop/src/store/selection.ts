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
 * ID of the panel currently being resized by the user.
 * Used by BrowserPanelBody to keep the native webview bounds in sync
 * during resize via a rAF loop (ResizeObserver doesn't fire on every frame).
 */
export const [resizingPanelId, setResizingPanelId] = createSignal<string | null>(null);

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
