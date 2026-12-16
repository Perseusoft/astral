import { describe, expect, it } from 'vitest';
import { dismissPrivateHint, isPrivateProfile, isPrivateShortcut, privateHintDismissed } from './private-browsing';

const key = (over: Partial<KeyboardEvent>) => ({ key: 'N', code: 'KeyN', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, ...over });

describe('private browsing vocabulary', () => {
  it('only the ephemeral profile is private', () => {
    expect(isPrivateProfile({ kind: 'ephemeral' })).toBe(true);
    expect(isPrivateProfile({ kind: 'default' })).toBe(false);
    expect(isPrivateProfile({ kind: 'project', id: 'shop' })).toBe(false);
    expect(isPrivateProfile(undefined)).toBe(false);
  });

  it('matches Cmd+Shift+N and Ctrl+Shift+N', () => {
    expect(isPrivateShortcut(key({ metaKey: true }))).toBe(true);
    expect(isPrivateShortcut(key({ ctrlKey: true }))).toBe(true);
  });

  it('ignores plain N, Cmd+N without Shift, Cmd+Shift+Alt+N and other keys', () => {
    expect(isPrivateShortcut(key({ shiftKey: false, metaKey: true, key: 'n' }))).toBe(false);
    expect(isPrivateShortcut(key({ metaKey: true, altKey: true }))).toBe(false);
    expect(isPrivateShortcut(key({ metaKey: false, ctrlKey: false }))).toBe(false);
    expect(isPrivateShortcut(key({ metaKey: true, key: 'T', code: 'KeyT' }))).toBe(false);
  });

  it('remembers that the hint was dismissed', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(privateHintDismissed(storage)).toBe(false);
    dismissPrivateHint(storage);
    expect(privateHintDismissed(storage)).toBe(true);
  });
});
