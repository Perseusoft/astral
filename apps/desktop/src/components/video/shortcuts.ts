/**
 * Keyboard shortcuts, and the rule that keeps them out of the chat box.
 *
 * ## Why the guard is the important half
 *
 * Astral's main surface is a text input. A player that listens for `Space` on
 * `window` turns every space bar in a sentence into a pause, and `f` into
 * fullscreen mid-word. That is not a rough edge, it is the app becoming
 * unusable while a video is open — and it is the single most common way a
 * hand-built player breaks its host.
 *
 * So the decision is a pure function of the event plus the active element, and
 * `isTypingTarget` is tested against every input shape this app actually has:
 * the chat input, the browser panel's address bar, the note editor's
 * `contenteditable`, and the settings fields.
 *
 * ## Why modifiers disqualify
 *
 * `Cmd+F` is find, `Ctrl+M` is minimise on some desktops, `Alt+←` is history
 * back in the browser panel. A player that swallows them steals an OS or app
 * gesture, which is worse than not having the shortcut. Only the bare key
 * counts. `Shift` is the exception the arrow keys want (shift-arrow for a
 * bigger jump), so it is allowed to pass through as a modifier *flag* rather
 * than a disqualifier.
 */

/** Every action the keyboard can reach. */
export type PlayerShortcut =
  | 'toggle-play'
  | 'seek-back'
  | 'seek-forward'
  | 'seek-back-large'
  | 'seek-forward-large'
  | 'volume-up'
  | 'volume-down'
  | 'toggle-mute'
  | 'toggle-fullscreen'
  | 'toggle-subtitles'
  | 'exit-fullscreen';

/** The parts of a `KeyboardEvent` the decision reads. */
export interface ShortcutEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  /** `true` for the synthetic repeats of a held key. Allowed for seek/volume. */
  repeat?: boolean;
}

/** Enough of an `Element` to tell whether it eats keystrokes. */
export interface TypingTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?(name: string): string | null;
  closest?(selector: string): unknown;
  type?: string;
  readOnly?: boolean;
}

/**
 * `<input type>` values that are buttons wearing an input's clothes.
 *
 * `Space` on a checkbox is the browser's own activation gesture and we must
 * not take it, but `Space` on `type="button"` is also the browser's. Either
 * way the answer is "not typing, but also not ours" — see `resolveShortcut`,
 * which treats any focused form control as off limits for `Space`.
 */
const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Is the focused element somewhere a keystroke means a character?
 *
 * Conservative by design: anything that *might* be a text surface counts, and
 * the cost of a false positive is one shortcut that needs a click on the video
 * first. The cost of a false negative is a corrupted message.
 */
export function isTypingTarget(element: TypingTargetLike | null | undefined): boolean {
  if (!element) return false;

  if (element.isContentEditable === true) return true;

  const tag = (element.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (element.type ?? 'text').toLowerCase();
    // A read-only text field still owns its selection and its arrow keys.
    return !NON_TEXT_INPUT_TYPES.has(type);
  }

  const role = element.getAttribute?.('role');
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;

  // The note editor nests its caret inside spans; the `contenteditable` host
  // is an ancestor, so `isContentEditable` on the deepest node is the reliable
  // read — but jsdom and older WebKit do not always set it on text nodes'
  // parents. Walking up catches those.
  try {
    if (element.closest?.('[contenteditable="true"], [contenteditable=""]')) return true;
  } catch {
    // `closest` on a detached or exotic node. Not typing, then.
  }
  return false;
}

/**
 * Which action a key press means, or `null` for "not ours — let it through".
 *
 * `activeElement` is passed rather than read off the event target because the
 * listener is on `window`: a key pressed while the chat input has focus has
 * the input as its target *and* as the active element, but a key pressed with
 * nothing focused has `document.body` as its target, and `body` is not a
 * typing surface. Reading the active element is the question we actually mean.
 */
export function resolveShortcut(
  event: ShortcutEventLike,
  activeElement: TypingTargetLike | null | undefined,
): PlayerShortcut | null {
  // Escape is the one key that must work from anywhere, because the thing it
  // undoes (fullscreen) can be covering the element that has focus. The
  // browser fires its own fullscreen exit too; handling it is idempotent.
  if (event.key === 'Escape' && !hasCommandModifier(event)) return 'exit-fullscreen';

  if (hasCommandModifier(event)) return null;
  if (isTypingTarget(activeElement)) return null;

  switch (event.key) {
    case ' ':
    case 'Spacebar': // old WebKit spells it out
    case 'k': // the gesture YouTube taught everyone
    case 'K':
      // Space on a focused button or link is that control's activation. Taking
      // it would mean the pause button toggles twice on one press.
      return isActivatableTarget(activeElement) ? null : 'toggle-play';
    case 'ArrowLeft':
      return event.shiftKey ? 'seek-back-large' : 'seek-back';
    case 'ArrowRight':
      return event.shiftKey ? 'seek-forward-large' : 'seek-forward';
    case 'ArrowUp':
      return 'volume-up';
    case 'ArrowDown':
      return 'volume-down';
    case 'f':
    case 'F':
      return 'toggle-fullscreen';
    case 'm':
    case 'M':
      return 'toggle-mute';
    case 'c':
    case 'C':
      return 'toggle-subtitles';
    default:
      return null;
  }
}

/** Ctrl, Cmd or Alt held — the press belongs to the OS or to the app shell. */
function hasCommandModifier(event: ShortcutEventLike): boolean {
  return event.ctrlKey === true || event.metaKey === true || event.altKey === true;
}

/** A focused control whose own `Space` handling we must not steal. */
function isActivatableTarget(element: TypingTargetLike | null | undefined): boolean {
  if (!element) return false;
  const tag = (element.tagName ?? '').toUpperCase();
  return tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'INPUT';
}

/** Seconds a plain arrow moves, and what Shift upgrades it to. */
export const SEEK_STEP_SECONDS = 5;
export const SEEK_STEP_LARGE_SECONDS = 30;
/** One arrow press of volume, as a fraction of full. */
export const VOLUME_STEP = 0.05;

/**
 * Apply a shortcut to a numeric state, so the component holds no arithmetic.
 *
 * Both are clamped here because both have a failure that is invisible in
 * review: a negative `currentTime` throws nothing and silently restarts the
 * video, and a `volume` above 1 throws `IndexSizeError` in WebKit and kills
 * the handler.
 */
export function seekBy(currentTime: number, delta: number, duration: number): number {
  const base = Number.isFinite(currentTime) ? currentTime : 0;
  const next = base + delta;
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  return Math.min(max, Math.max(0, next));
}

export function volumeBy(volume: number, delta: number): number {
  const base = Number.isFinite(volume) ? volume : 1;
  // Rounded to three places: repeated 0.05 steps accumulate float dust, and
  // the persisted value ends up as 0.15000000000000002 in the user's profile.
  return Math.round(Math.min(1, Math.max(0, base + delta)) * 1000) / 1000;
}

/** The seek delta a shortcut implies, or 0 for the ones that do not seek. */
export function seekDeltaFor(shortcut: PlayerShortcut): number {
  switch (shortcut) {
    case 'seek-back':
      return -SEEK_STEP_SECONDS;
    case 'seek-forward':
      return SEEK_STEP_SECONDS;
    case 'seek-back-large':
      return -SEEK_STEP_LARGE_SECONDS;
    case 'seek-forward-large':
      return SEEK_STEP_LARGE_SECONDS;
    default:
      return 0;
  }
}
