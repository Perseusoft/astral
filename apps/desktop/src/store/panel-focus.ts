import { createSignal } from 'solid-js';

/**
 * The panel the user is working in. Set on pointerdown (capture phase) and on
 * focusin inside a panel; it moves when another panel takes the focus and is
 * cleared when the focused panel is closed, hidden or minimized.
 *
 * Clicking the empty canvas keeps the focus on the last panel, like OS windows.
 */
const [focusedPanelId, setFocusedPanelIdSignal] = createSignal<string | null>(null);

export { focusedPanelId };

export function focusPanel(id: string): void {
  if (focusedPanelId() !== id) setFocusedPanelIdSignal(id);
}

/** Clears the focus only if `id` is the focused panel (closing another panel keeps it). */
export function clearPanelFocus(id: string): void {
  if (focusedPanelId() === id) setFocusedPanelIdSignal(null);
}

export function isPanelFocused(id: string): boolean {
  return focusedPanelId() === id;
}
