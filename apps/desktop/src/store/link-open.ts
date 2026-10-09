/**
 * Where links go — the preference, and the one pending question.
 *
 * ## The preference, and why it is opt-in rather than learned
 *
 * A dialog on every link click is exhausting by the fifth link, so the choice
 * has to be rememberable. It is remembered only when the user *ticks a box*,
 * never inferred from one click:
 *
 *  • Learning silently from the first click would make a single press rewrite
 *    the behaviour of a feature the user has used exactly once, and they would
 *    have no idea it happened — the second link just behaves differently with
 *    no explanation. That is the failure mode where a good default feels like a
 *    bug.
 *  • A per-session default was the other candidate and is worse than both: it
 *    gives the user a rule that evaporates, so "why is it asking me again?"
 *    becomes a recurring question with a correct answer nobody can guess.
 *
 * So: ask by default, remember on request, persisted, and reversible from three
 * places — the Shift+click escape, the Settings row, and the chooser itself the
 * next time it opens. The reversibility is the part that earns the tick-box;
 * see `lib/link-open.ts` for the modifier table.
 *
 * ## Why the pending request is a store and not a prop
 *
 * The click happens inside `@astral/uadp-renderer`, which cannot import this
 * module (it is type-checked and published standalone), and the chooser must
 * render at the top of the app where nothing clips it. The renderer dispatches
 * a DOM event, `App` routes it, and this store is the handoff between them.
 */

import { createSignal } from 'solid-js';
import {
  DEFAULT_LINK_PREFERENCE,
  resolveLinkPreference,
  type LinkPreference,
} from '../lib/link-open';

const LS_LINK_OPEN = 'astral:link-open';

/* ────────────────────────────────────────────────────────────────────
 * The preference
 * ──────────────────────────────────────────────────────────────────── */

function read(): LinkPreference {
  try {
    return resolveLinkPreference(localStorage.getItem(LS_LINK_OPEN));
  } catch {
    // A webview with storage denied still has to open links. Asking is the
    // right behaviour to fall back to: it is the only one that cannot be wrong.
    return DEFAULT_LINK_PREFERENCE;
  }
}

const [linkPreference, setLinkPreferenceSignal] = createSignal<LinkPreference>(read());

export function setLinkPreference(value: string): void {
  const next = resolveLinkPreference(value);
  setLinkPreferenceSignal(next);
  try {
    localStorage.setItem(LS_LINK_OPEN, next);
  } catch {}
}

export { linkPreference };

/* ────────────────────────────────────────────────────────────────────
 * The pending question
 * ──────────────────────────────────────────────────────────────────── */

/** Everything the chooser needs to describe the link it is asking about. */
export interface PendingLink {
  url: string;
  /** The result's headline, when the card that was clicked had one. */
  title: string;
  /** `source_domain` / `domain`, for the favicon row. */
  domain: string;
  favicon: string;
  /**
   * Whether the "read it as UADP" card is on offer at all.
   *
   * False for an interactive web app and for the original of a page already
   * derived — see `LinkRequest.readable`. The chooser hides the card rather
   * than drawing one that would spend a fetch to redraw the panel behind it.
   */
  readable: boolean;
  /**
   * Where keyboard focus was when the link was activated, so dismissing the
   * chooser can put it back. Null when the click came from a non-focusable
   * element, which is most mouse clicks and is fine — there is nowhere to
   * return to.
   */
  returnFocus: HTMLElement | null;
}

const [pendingLink, setPendingLink] = createSignal<PendingLink | null>(null);

/** Raise the chooser for a link. Replaces any question already on screen. */
export function askAboutLink(link: PendingLink): void {
  setPendingLink(link);
}

/**
 * Dismiss the chooser and hand focus back.
 *
 * Focus restoration is not optional and not cosmetic: a keyboard user who
 * presses Escape on a modal and lands at the top of the document has lost the
 * list they were reading. The element is re-checked for being in the document
 * first — the panel behind the dialog can have closed while it was open, and
 * focusing a detached node silently moves focus to `body`.
 */
export function dismissLink(): void {
  const target = pendingLink()?.returnFocus ?? null;
  setPendingLink(null);
  if (target && target.isConnected) {
    try {
      target.focus();
    } catch {}
  }
}

export { pendingLink };
