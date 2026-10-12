/**
 * What a click on a link resolves to.
 *
 * ## Why this is a function and not an `if` in the click handler
 *
 * There are four destinations a link can have and three inputs that pick
 * between them (a remembered preference, the modifier keys that were held, and
 * whether a UADP read of this particular URL means anything). That is a truth
 * table, and a truth table spread across five components is a truth table with
 * five different answers in it. Everything that decides lives here, takes its
 * inputs as arguments, touches no DOM and no store, and is tested as
 * arithmetic — the same discipline `panel-arrangement.ts` is held to.
 *
 * ## The rule being encoded
 *
 * Astral is the browser. A web result handed to Safari is the product
 * conceding the one thing it exists to do, so the system browser stops being
 * what a plain click does. It does not stop being *reachable* — see `external`
 * below — it stops being the default.
 */

/** Where a link click ends up. */
export type LinkAction =
  /** Raise the chooser and let the user say. */
  | 'ask'
  /** Derive the page into UADP and render it in a panel. */
  | 'read'
  /** Load the page in an Astral browser panel (a native webview). */
  | 'browse'
  /**
   * Play it in the floating Mini TV.
   *
   * Only ever offered for a link `lib/minitv-source.ts` recognises as a single
   * piece of video, and — like `external` — never reachable from a remembered
   * preference. "Always open every link in the Mini TV" is not a setting that
   * could mean anything: the overwhelming majority of links are not video, and
   * a preference that silently falls through to `browse` for all of them is a
   * preference whose name describes almost nothing it does.
   *
   * Nor is it reachable from a modifier. The three modifiers are already spoken
   * for and a fourth would be a keystroke nobody could guess for a destination
   * that only exists on some links.
   */
  | 'minitv'
  /**
   * Hand the URL to the operating system.
   *
   * Kept because some pages genuinely are not Astral's business — a bank's
   * 3-D Secure step, an OAuth consent screen that refuses an embedded
   * webview, a file the OS should download and open with something else. The
   * escape has to exist or those become dead ends; it just is not the default,
   * and it is never what a remembered preference means.
   */
  | 'external';

/**
 * The preference, as persisted.
 *
 * `external` is deliberately NOT a value here. "Always open every link in
 * Safari" is a setting that turns Astral back into a launcher, and the one
 * place that behaviour belongs is a deliberate per-click gesture.
 */
export type LinkPreference = 'ask' | 'read' | 'browse';

export const LINK_PREFERENCES: readonly LinkPreference[] = ['ask', 'read', 'browse'];

/** The protocol-ish default: ask, because the first click is not a policy. */
export const DEFAULT_LINK_PREFERENCE: LinkPreference = 'ask';

/** Only the four flags a `MouseEvent` carries, so callers can pass the event. */
export interface LinkModifiers {
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}

export interface LinkResolution {
  /** The destination. */
  action: LinkAction;
  /**
   * Why, as a short tag. Not shown to the user — it is what a test asserts on
   * and what a dev-mode log prints, so "it opened in the wrong place" is one
   * console line rather than a bisect.
   */
  reason:
    | 'modifier-external'
    | 'modifier-browse'
    | 'modifier-ask'
    | 'not-readable'
    | 'preference';
}

export interface LinkRequest {
  /**
   * Whether deriving this URL into UADP is a meaningful thing to offer.
   *
   * False for a page the user is *already* reading as UADP (the article
   * panel's "open original" — resolving that to `read` would re-derive what is
   * on screen and look like a dead control), and false for an interactive web
   * app where there is no article to extract. A non-readable link never asks,
   * because a chooser with one card is a dialog that wastes a click.
   */
  readable: boolean;
  preference: LinkPreference;
  modifiers?: LinkModifiers;
}

/**
 * Resolve a click.
 *
 * Precedence, highest first — the order matters and is the whole design:
 *
 *  1. **Alt/Option** → the system browser. The escape outranks everything
 *     including a remembered preference, because it is what the user reaches
 *     for precisely when Astral is the wrong place for this one page.
 *  2. **Cmd/Ctrl** → an Astral browser panel. This is the "open in a new tab"
 *     gesture every browser has trained into people, and in Astral a browser
 *     panel *is* the tab. Checked against the app's existing accelerators:
 *     Cmd+Z (canvas undo) and Cmd+T (new browser panel) are keydown handlers
 *     with no click involvement, so nothing collides.
 *  3. **Shift** → the chooser, even when a preference is remembered. This is
 *     the way back: without it, a user who ticked "remember" on `browse` could
 *     never reach the UADP read again without visiting Settings, which is how
 *     a convenience becomes a trap.
 *  4. **Not readable** → browse. There is only one honest offer, so it is made
 *     rather than put behind a dialog.
 *  5. Otherwise the remembered preference, which is `ask` until the user says
 *     otherwise.
 */
export function resolveLinkAction(request: LinkRequest): LinkResolution {
  const m = request.modifiers ?? {};

  if (m.altKey) return { action: 'external', reason: 'modifier-external' };
  if (m.metaKey || m.ctrlKey) return { action: 'browse', reason: 'modifier-browse' };
  if (m.shiftKey) return { action: 'ask', reason: 'modifier-ask' };

  if (!request.readable) return { action: 'browse', reason: 'not-readable' };

  return { action: request.preference, reason: 'preference' };
}

/**
 * Narrow an unknown string (a localStorage read) to a preference.
 *
 * Anything unrecognised — a stale value from an older build, a hand-edited
 * key, `null` — becomes `ask`. Falling back to the question is the only safe
 * floor: the alternative is a stored typo silently deciding where every link
 * on the canvas goes.
 */
export function resolveLinkPreference(value: string | null | undefined): LinkPreference {
  return LINK_PREFERENCES.includes(value as LinkPreference)
    ? (value as LinkPreference)
    : DEFAULT_LINK_PREFERENCE;
}

/**
 * What an anchor inside borrowed HTML means when it is pressed.
 *
 * ## Why this is separated out and tested
 *
 * An agentic-read article is the publisher's own markup, rendered through
 * `innerHTML`. Its anchors are live, and before this change they had no
 * handler: pressing one navigated the APP's webview — not a panel, the window
 * Astral runs in — to whatever was linked. Astral vanished and came back as
 * someone's web page with no chrome to go back from.
 *
 * The interception that fixes it is a DOM listener and not unit-testable in a
 * useful way. The *judgement* inside it is, and it is where the mistakes are:
 * a bare `#`, the sanitizer's neutered `javascript:` (also rewritten to `#`),
 * and a document-internal footnote all have to be left alone, while everything
 * else has to be routed. Treating `#` as a destination opens a browser panel on
 * the app's own origin, which is a blank panel and a confused user.
 *
 * @param href  The anchor's `href` ATTRIBUTE — what the publisher wrote.
 * @param resolvedHref  The anchor's `.href` PROPERTY — resolved against the
 *   document, which is how a relative path in borrowed markup becomes
 *   absolute. Preferred when present, since a bare `/about` is meaningless on
 *   its own.
 * @param text  The link's text, for the chooser's heading.
 */
export function embeddedLinkIntent(
  href: string,
  resolvedHref: string,
  text: string,
): { url: string; title: string; readable: true } | null {
  const raw = (href ?? '').trim();
  if (!raw) return null;
  // In-document only. `#` is also what the article sanitizer rewrites a
  // `javascript:` href to, so this is the second half of that defence.
  if (raw.startsWith('#')) return null;
  const url = (resolvedHref ?? '').trim() || raw;
  // A resolved `javascript:` or `about:` is not somewhere to send anyone. The
  // renderer's own scheme gate catches these too; this keeps the chooser from
  // ever being raised about one in the first place.
  if (/^(javascript|data|about|blob|vbscript):/i.test(url)) return null;
  return { url, title: (text ?? '').trim().slice(0, 120), readable: true };
}

/**
 * What the chooser writes when "remember this" is ticked.
 *
 * A chosen action maps to the preference of the same name, and the two actions
 * that are not preferences map to nothing:
 *
 *  • `external` — see `LinkPreference`. Choosing the system browser once says
 *    nothing about the next link, and a tick-box that could make Safari the
 *    permanent default is a tick-box that un-browsers the app.
 *  • `ask` — "remember that I want to be asked" is already the default and is
 *    not reachable from inside the chooser anyway.
 *  • `minitv` — see `LinkAction`. It applies to the small minority of links
 *    that are video, so remembering it would be remembering a rule that cannot
 *    be followed for most of what the user clicks.
 */
export function preferenceForChoice(action: LinkAction): LinkPreference | null {
  return action === 'read' || action === 'browse' ? action : null;
}
