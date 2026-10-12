import { describe, expect, it } from 'vitest';
import {
  isTypingTarget,
  resolveShortcut,
  SEEK_STEP_LARGE_SECONDS,
  SEEK_STEP_SECONDS,
  seekBy,
  seekDeltaFor,
  volumeBy,
  VOLUME_STEP,
  type ShortcutEventLike,
  type TypingTargetLike,
} from './shortcuts';

/**
 * The guard is the important half.
 *
 * Astral's main surface is a text input. A player that listens for `Space` on
 * `window` turns every space bar in a message into a pause and every `f` into
 * fullscreen mid-word — the app becomes unusable while a video is open. So
 * most of this file is about what the player must NOT do, and the typing
 * targets below are the real ones this app has: the chat input, the browser
 * panel's address bar, the note editor's `contenteditable`, the settings
 * fields and the model picker's combobox.
 */

function element(partial: Partial<TypingTargetLike>): TypingTargetLike {
  return { getAttribute: () => null, closest: () => null, ...partial };
}

const key = (k: string, modifiers: Partial<ShortcutEventLike> = {}): ShortcutEventLike => ({
  key: k,
  ...modifiers,
});

describe('isTypingTarget', () => {
  it('is true for every text surface in this app', () => {
    expect(isTypingTarget(element({ tagName: 'TEXTAREA' }))).toBe(true); // chat input
    expect(isTypingTarget(element({ tagName: 'INPUT', type: 'text' }))).toBe(true); // address bar
    expect(isTypingTarget(element({ tagName: 'INPUT', type: 'search' }))).toBe(true);
    expect(isTypingTarget(element({ tagName: 'INPUT', type: 'url' }))).toBe(true);
    expect(isTypingTarget(element({ tagName: 'INPUT', type: 'password' }))).toBe(true);
    expect(isTypingTarget(element({ tagName: 'SELECT' }))).toBe(true);
    expect(isTypingTarget(element({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
  });

  /** An `<input>` with no `type` is a text input. */
  it('treats a type-less input as text', () => {
    expect(isTypingTarget(element({ tagName: 'INPUT' }))).toBe(true);
  });

  /** A read-only field still owns its arrow keys and its selection. */
  it('counts a read-only text field as typing', () => {
    expect(isTypingTarget(element({ tagName: 'INPUT', type: 'text', readOnly: true }))).toBe(true);
  });

  it('is false for the inputs that are really buttons', () => {
    for (const type of ['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file']) {
      expect(isTypingTarget(element({ tagName: 'INPUT', type })), type).toBe(false);
    }
  });

  it('follows an ARIA textbox even on a div', () => {
    expect(
      isTypingTarget(element({ tagName: 'DIV', getAttribute: (n) => (n === 'role' ? 'textbox' : null) })),
    ).toBe(true);
    expect(
      isTypingTarget(element({ tagName: 'DIV', getAttribute: (n) => (n === 'role' ? 'combobox' : null) })),
    ).toBe(true);
  });

  /**
   * The note editor nests the caret inside spans, and neither jsdom nor older
   * WebKit reliably sets `isContentEditable` on the descendant. Walking up is
   * what catches it.
   */
  it('walks up to a contenteditable ancestor', () => {
    expect(
      isTypingTarget(element({ tagName: 'SPAN', closest: (selector) => (selector.includes('contenteditable') ? {} : null) })),
    ).toBe(true);
  });

  it('is false for the body, for a button, and for nothing at all', () => {
    expect(isTypingTarget(element({ tagName: 'BODY' }))).toBe(false);
    expect(isTypingTarget(element({ tagName: 'BUTTON' }))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(undefined)).toBe(false);
  });

  it('survives a `closest` that throws on a detached node', () => {
    expect(
      isTypingTarget(element({ tagName: 'SPAN', closest: () => { throw new Error('detached'); } })),
    ).toBe(false);
  });
});

describe('resolveShortcut', () => {
  const body = element({ tagName: 'BODY' });
  const chat = element({ tagName: 'TEXTAREA' });

  it('maps the keys the brief asked for', () => {
    expect(resolveShortcut(key(' '), body)).toBe('toggle-play');
    expect(resolveShortcut(key('ArrowLeft'), body)).toBe('seek-back');
    expect(resolveShortcut(key('ArrowRight'), body)).toBe('seek-forward');
    expect(resolveShortcut(key('ArrowUp'), body)).toBe('volume-up');
    expect(resolveShortcut(key('ArrowDown'), body)).toBe('volume-down');
    expect(resolveShortcut(key('f'), body)).toBe('toggle-fullscreen');
    expect(resolveShortcut(key('m'), body)).toBe('toggle-mute');
  });

  it('accepts the uppercase forms, so Caps Lock does not break the player', () => {
    expect(resolveShortcut(key('F'), body)).toBe('toggle-fullscreen');
    expect(resolveShortcut(key('M'), body)).toBe('toggle-mute');
    expect(resolveShortcut(key('K'), body)).toBe('toggle-play');
    expect(resolveShortcut(key('C'), body)).toBe('toggle-subtitles');
  });

  /** THE test. Everything else in the player is cosmetic next to this. */
  it('fires nothing at all while the user is typing', () => {
    for (const k of [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'f', 'm', 'k', 'c']) {
      expect(resolveShortcut(key(k), chat), `${k} must not reach the player`).toBeNull();
    }
    expect(resolveShortcut(key('f'), element({ tagName: 'INPUT', type: 'text' }))).toBeNull();
    expect(resolveShortcut(key(' '), element({ tagName: 'DIV', isContentEditable: true }))).toBeNull();
  });

  /**
   * `Cmd+F` is find, `Ctrl+M` minimises, `Alt+←` is history back in the
   * browser panel. A player that swallows them steals an app or OS gesture.
   */
  it('ignores a key with a command modifier held', () => {
    expect(resolveShortcut(key('f', { metaKey: true }), body)).toBeNull();
    expect(resolveShortcut(key('m', { ctrlKey: true }), body)).toBeNull();
    expect(resolveShortcut(key('ArrowLeft', { altKey: true }), body)).toBeNull();
    expect(resolveShortcut(key(' ', { metaKey: true }), body)).toBeNull();
  });

  it('upgrades the arrows with Shift rather than refusing them', () => {
    expect(resolveShortcut(key('ArrowLeft', { shiftKey: true }), body)).toBe('seek-back-large');
    expect(resolveShortcut(key('ArrowRight', { shiftKey: true }), body)).toBe('seek-forward-large');
  });

  /**
   * `Space` on a focused button is that button's activation. Taking it too
   * would toggle playback twice on one press of the pause button.
   */
  it('leaves Space alone on a focused button or link', () => {
    expect(resolveShortcut(key(' '), element({ tagName: 'BUTTON' }))).toBeNull();
    expect(resolveShortcut(key(' '), element({ tagName: 'A' }))).toBeNull();
    // …but the other shortcuts still work from a focused button, which is
    // where focus lands after clicking play.
    expect(resolveShortcut(key('f'), element({ tagName: 'BUTTON' }))).toBe('toggle-fullscreen');
  });

  /**
   * Escape has to work from anywhere: the thing it closes can be covering
   * whatever has focus.
   */
  it('lets Escape through even from a text field', () => {
    expect(resolveShortcut(key('Escape'), chat)).toBe('exit-fullscreen');
    expect(resolveShortcut(key('Escape'), body)).toBe('exit-fullscreen');
    expect(resolveShortcut(key('Escape', { metaKey: true }), body)).toBeNull();
  });

  it('ignores keys that are not ours', () => {
    for (const k of ['a', 'Tab', 'Enter', 'Backspace', 'F5', 'PageDown', '1']) {
      expect(resolveShortcut(key(k), body), k).toBeNull();
    }
  });

  it('accepts old WebKit spelling the space bar out', () => {
    expect(resolveShortcut(key('Spacebar'), body)).toBe('toggle-play');
  });
});

describe('seekBy', () => {
  it('moves by the delta', () => {
    expect(seekBy(30, 5, 100)).toBe(35);
    expect(seekBy(30, -5, 100)).toBe(25);
  });

  /** A negative `currentTime` throws nothing and silently restarts the video. */
  it('never goes below zero', () => {
    expect(seekBy(2, -SEEK_STEP_SECONDS, 100)).toBe(0);
    expect(seekBy(0, -SEEK_STEP_LARGE_SECONDS, 100)).toBe(0);
  });

  it('never goes past the duration', () => {
    expect(seekBy(98, SEEK_STEP_SECONDS, 100)).toBe(100);
  });

  it('allows an unbounded forward seek on a live stream', () => {
    expect(seekBy(100, SEEK_STEP_SECONDS, Number.POSITIVE_INFINITY)).toBe(105);
    expect(seekBy(100, SEEK_STEP_SECONDS, Number.NaN)).toBe(105);
  });

  it('treats a NaN position as the start', () => {
    expect(seekBy(Number.NaN, SEEK_STEP_SECONDS, 100)).toBe(5);
  });
});

describe('volumeBy', () => {
  /** A volume above 1 throws `IndexSizeError` in WebKit and kills the handler. */
  it('clamps to 0–1', () => {
    expect(volumeBy(1, VOLUME_STEP)).toBe(1);
    expect(volumeBy(0, -VOLUME_STEP)).toBe(0);
    expect(volumeBy(0.98, 0.05)).toBe(1);
  });

  /**
   * Repeated 0.05 steps accumulate float dust, and the persisted value ends up
   * as 0.15000000000000002 in the user's profile.
   */
  it('rounds away float dust so the stored value stays readable', () => {
    let volume = 0;
    for (let i = 0; i < 3; i++) volume = volumeBy(volume, VOLUME_STEP);
    expect(volume).toBe(0.15);
  });

  it('treats a NaN volume as full', () => {
    expect(volumeBy(Number.NaN, 0)).toBe(1);
  });
});

describe('seekDeltaFor', () => {
  it('matches the shortcut it came from', () => {
    expect(seekDeltaFor('seek-back')).toBe(-SEEK_STEP_SECONDS);
    expect(seekDeltaFor('seek-forward')).toBe(SEEK_STEP_SECONDS);
    expect(seekDeltaFor('seek-back-large')).toBe(-SEEK_STEP_LARGE_SECONDS);
    expect(seekDeltaFor('seek-forward-large')).toBe(SEEK_STEP_LARGE_SECONDS);
  });

  it('is zero for the shortcuts that do not seek', () => {
    expect(seekDeltaFor('toggle-play')).toBe(0);
    expect(seekDeltaFor('toggle-mute')).toBe(0);
  });
});
