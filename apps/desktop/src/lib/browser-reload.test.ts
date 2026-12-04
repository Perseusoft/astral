import { describe, expect, it } from 'vitest';
import { isReloadAction, reloadActionForKey, resolveReloadTarget } from './browser-reload';

const key = (k: string, m: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) => ({
  key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...m,
});

describe('reloadActionForKey', () => {
  it('maps Cmd/Ctrl+R and F5 to reload', () => {
    expect(reloadActionForKey(key('r', { metaKey: true }))).toBe('reload');
    expect(reloadActionForKey(key('r', { ctrlKey: true }))).toBe('reload');
    expect(reloadActionForKey(key('F5'))).toBe('reload');
  });
  it('maps Shift+Cmd/Ctrl+R, Ctrl+F5 and Shift+F5 to hard', () => {
    expect(reloadActionForKey(key('R', { metaKey: true, shiftKey: true }))).toBe('hard');
    expect(reloadActionForKey(key('r', { ctrlKey: true, shiftKey: true }))).toBe('hard');
    expect(reloadActionForKey(key('F5', { ctrlKey: true }))).toBe('hard');
    expect(reloadActionForKey(key('F5', { shiftKey: true }))).toBe('hard');
  });
  it('ignores a bare R, Alt chords and other keys', () => {
    expect(reloadActionForKey(key('r'))).toBeNull();
    expect(reloadActionForKey(key('r', { metaKey: true, altKey: true }))).toBeNull();
    expect(reloadActionForKey(key('F5', { metaKey: true }))).toBeNull();
    expect(reloadActionForKey(key('t', { metaKey: true }))).toBeNull();
  });
});

describe('resolveReloadTarget', () => {
  it('prefers a focused tab window', () => {
    expect(resolveReloadTarget(true, 'a', 'b')).toEqual({ kind: 'tabwin' });
  });
  it('uses the last used panel, then the frontmost one', () => {
    expect(resolveReloadTarget(false, 'a', 'b')).toEqual({ kind: 'panel', id: 'a' });
    expect(resolveReloadTarget(false, null, 'b')).toEqual({ kind: 'panel', id: 'b' });
  });
  it('does nothing without a browser panel', () => {
    expect(resolveReloadTarget(false, null, null)).toEqual({ kind: 'none' });
  });
});

describe('isReloadAction', () => {
  it('accepts only the two actions', () => {
    expect(isReloadAction('reload')).toBe(true);
    expect(isReloadAction('hard')).toBe(true);
    expect(isReloadAction('open')).toBe(false);
  });
});
