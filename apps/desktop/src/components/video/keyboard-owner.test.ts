import { beforeEach, describe, expect, it } from 'vitest';
import {
  claimKeyboard,
  keyboardPlayerCount,
  ownsKeyboard,
  registerKeyboardPlayer,
  resetKeyboardOwners,
  unregisterKeyboardPlayer,
} from './keyboard-owner';

/**
 * One press of `Space` must pause one video.
 *
 * Astral's canvas can hold two Mini TV panels at once — a match in one, a
 * trailer in the other — and each mounts its own `window` listener. Without
 * this, `Space` pauses both.
 */

beforeEach(() => {
  resetKeyboardOwners();
});

describe('ownsKeyboard', () => {
  /**
   * The exception that matters for how the feature feels: the first video a
   * user opens must respond to `Space` without a click first, because nobody
   * expects otherwise and the alternative reads as a broken shortcut.
   */
  it('gives the keyboard to a lone player that was never touched', () => {
    registerKeyboardPlayer('a');
    expect(ownsKeyboard('a')).toBe(true);
  });

  it('gives it to the one the user last touched when there are several', () => {
    registerKeyboardPlayer('a');
    registerKeyboardPlayer('b');
    claimKeyboard('a');
    expect(ownsKeyboard('a')).toBe(true);
    expect(ownsKeyboard('b')).toBe(false);

    claimKeyboard('b');
    expect(ownsKeyboard('b')).toBe(true);
    expect(ownsKeyboard('a')).toBe(false);
  });

  /**
   * A stack rather than a single slot: closing the player you were using
   * should hand the keyboard back to the one you were using before, not to
   * nobody.
   */
  it('hands the keyboard back when the owner closes', () => {
    registerKeyboardPlayer('a');
    registerKeyboardPlayer('b');
    claimKeyboard('a');
    claimKeyboard('b');
    expect(ownsKeyboard('b')).toBe(true);

    unregisterKeyboardPlayer('b');
    expect(ownsKeyboard('a')).toBe(true);
  });

  it('is false for an unregistered player and when none are registered', () => {
    expect(ownsKeyboard('ghost')).toBe(false);
    registerKeyboardPlayer('a');
    expect(ownsKeyboard('ghost')).toBe(false);
  });

  it('never gives the keyboard to two players at once', () => {
    for (const id of ['a', 'b', 'c']) registerKeyboardPlayer(id);
    claimKeyboard('b');
    expect(['a', 'b', 'c'].filter(ownsKeyboard)).toEqual(['b']);
  });
});

describe('registration', () => {
  it('ignores a repeated registration rather than stacking duplicates', () => {
    registerKeyboardPlayer('a');
    registerKeyboardPlayer('a');
    expect(keyboardPlayerCount()).toBe(1);
  });

  /** A hover fires on every pointer move; re-claiming must not grow the stack. */
  it('does not grow the stack when the owner re-claims', () => {
    registerKeyboardPlayer('a');
    registerKeyboardPlayer('b');
    for (let i = 0; i < 20; i++) claimKeyboard('a');
    expect(keyboardPlayerCount()).toBe(2);
    expect(ownsKeyboard('a')).toBe(true);
  });

  it('tolerates unregistering something that was never there', () => {
    expect(() => unregisterKeyboardPlayer('ghost')).not.toThrow();
    expect(keyboardPlayerCount()).toBe(0);
  });

  /** A claim from a player that never registered still registers it, because a
      pointer event can arrive before the mount effect has run. */
  it('registers a player that claims before it registers', () => {
    claimKeyboard('a');
    expect(ownsKeyboard('a')).toBe(true);
  });
});
