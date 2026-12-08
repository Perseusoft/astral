import { beforeEach, describe, expect, it } from 'vitest';
import { clearPanelFocus, focusPanel, focusedPanelId, isPanelFocused } from './panel-focus';

describe('panel focus store', () => {
  beforeEach(() => {
    const id = focusedPanelId();
    if (id) clearPanelFocus(id);
  });

  it('starts with no focused panel', () => {
    expect(focusedPanelId()).toBeNull();
  });

  it('focuses the panel that received the pointer', () => {
    focusPanel('a');
    expect(isPanelFocused('a')).toBe(true);
    expect(isPanelFocused('b')).toBe(false);
  });

  it('moves between panels', () => {
    focusPanel('a');
    focusPanel('b');
    expect(focusedPanelId()).toBe('b');
    expect(isPanelFocused('a')).toBe(false);
  });

  it('clears when the focused panel is closed or minimized', () => {
    focusPanel('a');
    clearPanelFocus('a');
    expect(focusedPanelId()).toBeNull();
  });

  it('keeps the focus when a different panel goes away', () => {
    focusPanel('a');
    clearPanelFocus('b');
    expect(focusedPanelId()).toBe('a');
  });
});
