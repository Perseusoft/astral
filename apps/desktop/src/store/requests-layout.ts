/**
 * How wide the Requests panel itself is (not the window: a panel is smaller than the window and
 * can be resized on its own). `RequestsPanel` measures its root and writes here; the editor reads.
 * Width 0 means "not measured yet" and counts as wide, so nothing collapses before the first measure.
 */

import { createSignal } from 'solid-js';

/** Below this panel width the list column becomes a drawer. */
export const NARROW_BELOW = 760;
/** Below this width Save and Save as… shrink to icon buttons. */
export const COMPACT_BELOW = 520;

const [width, setWidth] = createSignal(0);

export const setRequestsPanelWidth = (w: number): void => {
  setWidth(w);
};
export const requestsPanelNarrow = (): boolean => width() > 0 && width() < NARROW_BELOW;
export const requestsPanelCompact = (): boolean => width() > 0 && width() < COMPACT_BELOW;
