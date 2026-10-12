/**
 * The one place a link click turns into something happening.
 *
 * `lib/link-open.ts` decides *what* a click means and knows nothing about the
 * app; this performs it and knows nothing about deciding. Keeping the two apart
 * is what lets the decision be tested as arithmetic while the three
 * destinations stay where they already live — the deriver behind
 * `astral:read-agentic`, `dataStore.spawnBrowserPanel`, and the renderer's
 * `openExternal`. Nothing here is new machinery; it is a switch over machinery
 * that already shipped.
 */

import { openExternal } from '@astral/uadp-renderer';
import { dataStore } from '../store/data';
import { askAboutLink, linkPreference } from '../store/link-open';
import { openMiniTv } from '../store/minitv';
import { playableChannel } from './minitv-source';
import {
  embeddedLinkIntent,
  resolveLinkAction,
  type LinkAction,
  type LinkModifiers,
} from './link-open';

/** A request to open a link, from wherever the click happened. */
export interface LinkIntent {
  url: string;
  title?: string;
  domain?: string;
  favicon?: string;
  /** See `LinkRequest.readable`. Defaults to true. */
  readable?: boolean;
  modifiers?: LinkModifiers;
  /** Where to put focus back if this ends up raising, and then closing, the chooser. */
  returnFocus?: HTMLElement | null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Carry out one resolved action.
 *
 * Exported separately from `routeLink` because the chooser calls it: when the
 * user presses a card, the decision has already been made by a human and
 * re-running the resolver would just re-read a preference that is not what they
 * pressed.
 */
export function performLinkAction(action: LinkAction, intent: LinkIntent): void {
  const url = intent.url;
  if (!url) return;

  switch (action) {
    case 'read':
      // The derive pipeline, untouched: gateway prism → local fetch →
      // on-device prism → gateway Readability. It is what the old "Read" chip
      // fired and it is still the same listener in `App.tsx`.
      window.dispatchEvent(
        new CustomEvent('astral:read-agentic', {
          detail: {
            url,
            title: intent.title ?? '',
            domain: intent.domain || hostOf(url),
            favicon:
              intent.favicon ||
              `https://www.google.com/s2/favicons?domain=${intent.domain || hostOf(url)}&sz=32`,
          },
        }),
      );
      return;

    case 'browse':
      // A native Tauri webview in a floating panel — a real browser, which is
      // why arbitrary sites work here and an iframe would have hit
      // `X-Frame-Options` on half the web.
      dataStore.spawnBrowserPanel(url);
      return;

    case 'minitv': {
      // The floating window, from the chooser's third card. Recognition is
      // re-run here rather than trusted from the caller: `performLinkAction` is
      // the one place an action becomes a thing that happens, and a `minitv`
      // action for a URL that is not video would otherwise open a frame with
      // nothing in it. When it is not recognised the link falls through to a
      // browser panel, which at least shows the user the page they clicked.
      const playable = playableChannel(url, {
        title: intent.title,
        posterUrl: intent.favicon,
      });
      if (playable) openMiniTv({ channel: playable, reason: 'user' });
      else dataStore.spawnBrowserPanel(url);
      return;
    }

    case 'external':
      // The escape. Reached by Alt-click and by the chooser's third row, never
      // by a plain click and never by a remembered preference.
      void openExternal(url);
      return;

    case 'ask':
      askAboutLink({
        url,
        title: intent.title ?? '',
        domain: intent.domain || hostOf(url),
        favicon:
          intent.favicon ||
          `https://www.google.com/s2/favicons?domain=${intent.domain || hostOf(url)}&sz=32`,
        readable: intent.readable !== false,
        returnFocus: intent.returnFocus ?? null,
      });
      return;
  }
}

/**
 * Resolve a link click against the user's preference and do it.
 *
 * Returns the action taken, which is what a caller logs and what a future test
 * of the wiring would assert on.
 */
export function routeLink(intent: LinkIntent): LinkAction {
  const { action, reason } = resolveLinkAction({
    readable: intent.readable !== false,
    preference: linkPreference(),
    modifiers: intent.modifiers,
  });
  if (import.meta.env.DEV) {
    console.log(`[link] ${action} (${reason}) → ${intent.url}`);
  }
  performLinkAction(action, intent);
  return action;
}

/**
 * Intercept clicks on anchors inside HTML Astral did not write.
 *
 * ## Why this exists, and why it is the most important call site in the change
 *
 * An agentic-read article renders the publisher's own markup through
 * `innerHTML`, live anchors and all. Those anchors had no handler: a press on
 * one navigated the APP's webview — not a panel, not a tab, the window Astral
 * itself is running in — to whatever the publisher linked. The product
 * disappears and comes back as someone's web page, with no back button,
 * because the chrome that would have held one has been replaced by the
 * destination. That is a worse outcome than the system-browser hand-off this
 * whole change is about, and it was sitting one click inside the feature.
 *
 * One delegated listener on the container catches every anchor in the body
 * however deeply nested, including ones that arrive later, which is the only
 * approach that survives the sanitizer being changed by someone else.
 *
 * Returns a teardown function, for `onCleanup`.
 */
export function interceptEmbeddedLinks(container: HTMLElement): () => void {
  const onClick = (e: MouseEvent): void => {
    const anchor = (e.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;
    // Default-prevented unconditionally, before the judgement: whatever this
    // anchor turns out to mean, "navigate the application away" is not it.
    e.preventDefault();
    const intent = embeddedLinkIntent(
      anchor.getAttribute('href') ?? '',
      anchor.href ?? '',
      anchor.textContent ?? '',
    );
    // null ⇒ in-document or not a destination. Swallowed, which is what a
    // footnote anchor in an extracted article should do.
    if (!intent) return;
    e.stopPropagation();
    routeLink({
      ...intent,
      modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
      returnFocus: anchor,
    });
  };
  // Capture, so a publisher's own handler — if one ever survives the
  // sanitizer — cannot get there first.
  container.addEventListener('click', onClick, true);
  return () => container.removeEventListener('click', onClick, true);
}
