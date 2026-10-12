/**
 * Which player the keyboard is talking to.
 *
 * ## The problem a single `window` listener creates
 *
 * Astral's canvas can hold several panels at once, and nothing stops two of
 * them from being Mini TVs — a match in one, a trailer in the other. Each one
 * mounts its own `keydown` listener on `window`, so one press of `Space`
 * pauses both. Then Picture-in-Picture puts a third player in a second window
 * and the arithmetic gets worse.
 *
 * Scoping the listener to the player's own element does not fix it either: a
 * `<video>` is not focusable by default, and making it focusable means a focus
 * ring and a tab stop on every video on screen, which is a worse UI than the
 * bug.
 *
 * ## The rule
 *
 * The keyboard belongs to the player the user most recently touched — clicked
 * in, hovered, or moved focus into. It is a stack rather than a single slot so
 * that closing the player you were using hands the keyboard back to the one
 * you were using before, instead of to nobody.
 *
 * A player that has never been touched does not own the keyboard, with one
 * exception: when exactly one player is registered, it owns it. Otherwise the
 * first video a user opens would need a click before `Space` worked, which
 * nobody expects and which reads as the shortcut being broken.
 *
 * Module-level state, deliberately: the question is "which player, out of all
 * of them", and that is not a question any one component can answer. Within
 * one window, that is all of them; the popped-out PiP window has its own
 * module instance and its own stack, which is correct — it has its own OS
 * focus too.
 */

/** Registered players, oldest first. The last entry owns the keyboard. */
let stack: string[] = [];

/** Register a player. Called on mount. */
export function registerKeyboardPlayer(id: string): void {
  if (!stack.includes(id)) stack.push(id);
}

/** Deregister. Called on cleanup; the previous player gets the keyboard back. */
export function unregisterKeyboardPlayer(id: string): void {
  stack = stack.filter((entry) => entry !== id);
}

/** The user touched this player. Moves it to the top of the stack. */
export function claimKeyboard(id: string): void {
  stack = stack.filter((entry) => entry !== id);
  stack.push(id);
}

/**
 * Does this player get the key press?
 *
 * The single-player case is answered `true` regardless of whether it was ever
 * claimed — see the module note on why.
 */
export function ownsKeyboard(id: string): boolean {
  if (stack.length === 0) return false;
  if (stack.length === 1) return stack[0] === id;
  return stack[stack.length - 1] === id;
}

/** How many players are registered. For tests, and for assertions. */
export function keyboardPlayerCount(): number {
  return stack.length;
}

/** Test seam: forget every registration. */
export function resetKeyboardOwners(): void {
  stack = [];
}
