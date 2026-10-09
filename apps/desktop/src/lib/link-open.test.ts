import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LINK_PREFERENCE,
  embeddedLinkIntent,
  LINK_PREFERENCES,
  preferenceForChoice,
  resolveLinkAction,
  resolveLinkPreference,
  type LinkModifiers,
  type LinkPreference,
} from './link-open';

/**
 * The link-click truth table, asserted exhaustively.
 *
 * What these tests cover is the decision and nothing else: given a remembered
 * preference, a set of held modifiers and whether the URL is worth deriving,
 * which of the four destinations does the click have. That is the part that can
 * be wrong in a way no screenshot reveals — "it went to Safari" and "it went to
 * a browser panel" look identical in a bug report written an hour later.
 *
 * What they do NOT cover, said plainly here and in the report: the dialog. A
 * modal's real failures are that it renders behind a native webview, that focus
 * lands on the wrong card, that Escape does not return focus to where it came
 * from, and that the backdrop eats the click. None of those are reachable from
 * a unit test — jsdom has no OS compositor, so the webview-occlusion hazard in
 * particular is unobservable here by construction. They were checked by hand in
 * `cargo tauri dev` and the observations are in the report.
 */

const NONE: LinkModifiers = {};

describe('resolveLinkAction — the remembered preference', () => {
  it('asks by default, which is what an un-set preference is', () => {
    expect(DEFAULT_LINK_PREFERENCE).toBe('ask');
    expect(resolveLinkAction({ readable: true, preference: 'ask', modifiers: NONE })).toEqual({
      action: 'ask',
      reason: 'preference',
    });
  });

  it('goes straight to the UADP read once the user remembered that', () => {
    expect(resolveLinkAction({ readable: true, preference: 'read', modifiers: NONE })).toEqual({
      action: 'read',
      reason: 'preference',
    });
  });

  it('goes straight to an Astral browser panel once the user remembered that', () => {
    expect(resolveLinkAction({ readable: true, preference: 'browse', modifiers: NONE })).toEqual({
      action: 'browse',
      reason: 'preference',
    });
  });

  it('never resolves a plain click to the system browser, under any preference', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(resolveLinkAction({ readable: true, preference, modifiers: NONE }).action).not.toBe(
        'external',
      );
      expect(resolveLinkAction({ readable: false, preference, modifiers: NONE }).action).not.toBe(
        'external',
      );
    }
  });

  it('treats an absent modifiers object the same as no modifiers held', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(resolveLinkAction({ readable: true, preference }).action).toBe(
        resolveLinkAction({ readable: true, preference, modifiers: NONE }).action,
      );
    }
  });
});

describe('resolveLinkAction — modifiers', () => {
  it('Alt reaches the system browser from every preference', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(
        resolveLinkAction({ readable: true, preference, modifiers: { altKey: true } }),
      ).toEqual({ action: 'external', reason: 'modifier-external' });
    }
  });

  it('Alt reaches the system browser even for a link that cannot be read', () => {
    expect(
      resolveLinkAction({ readable: false, preference: 'browse', modifiers: { altKey: true } })
        .action,
    ).toBe('external');
  });

  it('Cmd and Ctrl both open a browser panel, from every preference', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(
        resolveLinkAction({ readable: true, preference, modifiers: { metaKey: true } }),
      ).toEqual({ action: 'browse', reason: 'modifier-browse' });
      expect(
        resolveLinkAction({ readable: true, preference, modifiers: { ctrlKey: true } }),
      ).toEqual({ action: 'browse', reason: 'modifier-browse' });
    }
  });

  it('Shift forces the chooser back open over a remembered preference', () => {
    // This is the escape that makes "remember" safe to tick. Without it, a
    // remembered `browse` hides the UADP read for the rest of time.
    for (const preference of LINK_PREFERENCES) {
      expect(
        resolveLinkAction({ readable: true, preference, modifiers: { shiftKey: true } }),
      ).toEqual({ action: 'ask', reason: 'modifier-ask' });
    }
  });

  it('Shift on an unreadable link still asks nothing — there is one offer', () => {
    // Precedence puts Shift above the readable check, so this asserts the
    // documented order rather than a convenience: the chooser is reachable, and
    // it is the chooser's job to show one card when only one offer exists.
    expect(
      resolveLinkAction({ readable: false, preference: 'read', modifiers: { shiftKey: true } })
        .action,
    ).toBe('ask');
  });
});

describe('resolveLinkAction — precedence', () => {
  it('Alt outranks Cmd', () => {
    expect(
      resolveLinkAction({
        readable: true,
        preference: 'read',
        modifiers: { altKey: true, metaKey: true },
      }).action,
    ).toBe('external');
  });

  it('Alt outranks Shift', () => {
    expect(
      resolveLinkAction({
        readable: true,
        preference: 'read',
        modifiers: { altKey: true, shiftKey: true },
      }).action,
    ).toBe('external');
  });

  it('Cmd outranks Shift', () => {
    expect(
      resolveLinkAction({
        readable: true,
        preference: 'browse',
        modifiers: { metaKey: true, shiftKey: true },
      }).action,
    ).toBe('browse');
  });

  it('every modifier at once still resolves to the escape', () => {
    expect(
      resolveLinkAction({
        readable: true,
        preference: 'read',
        modifiers: { altKey: true, metaKey: true, ctrlKey: true, shiftKey: true },
      }).action,
    ).toBe('external');
  });
});

describe('resolveLinkAction — a link with nothing to read', () => {
  it('browses instead of asking, so the chooser never shows one card', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(resolveLinkAction({ readable: false, preference, modifiers: NONE })).toEqual({
        action: 'browse',
        reason: 'not-readable',
      });
    }
  });

  it('in particular never re-derives a page the user is already reading', () => {
    // `preference: 'read'` + "open the original" is the circular case: the
    // panel on screen IS the derived read, so resolving to `read` would spend a
    // fetch to redraw what is already there.
    expect(
      resolveLinkAction({ readable: false, preference: 'read', modifiers: NONE }).action,
    ).toBe('browse');
  });
});

describe('embeddedLinkIntent — anchors inside a publisher’s own markup', () => {
  it('routes a real destination, resolved and titled', () => {
    expect(
      embeddedLinkIntent('/about', 'https://example.com/about', '  About us \n'),
    ).toEqual({ url: 'https://example.com/about', title: 'About us', readable: true });
  });

  it('prefers the resolved href, because a relative path alone means nothing', () => {
    // The article was extracted from somewhere else; `/about` on its own would
    // resolve against Astral's own origin and open a blank panel.
    const intent = embeddedLinkIntent('/about', 'https://example.com/about', 'About');
    expect(intent?.url).toBe('https://example.com/about');
  });

  it('falls back to the written href when nothing resolved it', () => {
    expect(embeddedLinkIntent('https://example.com/x', '', 'X')?.url).toBe('https://example.com/x');
  });

  it('leaves a footnote anchor alone', () => {
    expect(embeddedLinkIntent('#fn1', 'https://example.com/a#fn1', '1')).toBeNull();
    expect(embeddedLinkIntent('#', 'https://example.com/a#', '')).toBeNull();
  });

  it('leaves the sanitizer’s neutered javascript: href alone', () => {
    // `sanitizeArticleHtml` rewrites `href="javascript:…"` to `href="#"`. That
    // must not become "open the app's own URL in a browser panel".
    expect(embeddedLinkIntent('#', 'https://example.com/article', 'Click me')).toBeNull();
  });

  it('refuses a script-ish or non-page scheme outright, before anything is offered', () => {
    for (const url of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>x</script>',
      'about:blank',
      'blob:https://example.com/abc',
      'vbscript:msgbox',
    ]) {
      expect(embeddedLinkIntent(url, url, 'x'), url).toBeNull();
    }
  });

  it('ignores an empty or whitespace href', () => {
    expect(embeddedLinkIntent('', '', '')).toBeNull();
    expect(embeddedLinkIntent('   ', '', '')).toBeNull();
  });

  it('caps the title, because a link’s text can be a paragraph', () => {
    const intent = embeddedLinkIntent('https://e.com/x', 'https://e.com/x', 'a'.repeat(400));
    expect(intent?.title).toHaveLength(120);
  });

  it('always offers the read — an article’s own links are pages', () => {
    expect(embeddedLinkIntent('https://e.com/x', 'https://e.com/x', 'x')?.readable).toBe(true);
  });
});

describe('resolveLinkPreference', () => {
  it('accepts the three it persists', () => {
    for (const preference of LINK_PREFERENCES) {
      expect(resolveLinkPreference(preference)).toBe(preference);
    }
  });

  it('falls back to asking for anything it does not recognise', () => {
    const junk = [null, undefined, '', 'external', 'READ', 'system', 'safari', '{}'];
    for (const value of junk) {
      expect(resolveLinkPreference(value)).toBe('ask');
    }
  });

  it('cannot be talked into making the system browser the default', () => {
    // The one value a stale or hand-edited key must never resolve to.
    expect(resolveLinkPreference('external')).not.toBe('external');
    expect(LINK_PREFERENCES as readonly string[]).not.toContain('external');
  });
});

describe('preferenceForChoice', () => {
  it('remembers the two choices that are preferences', () => {
    expect(preferenceForChoice('read')).toBe('read');
    expect(preferenceForChoice('browse')).toBe('browse');
  });

  it('remembers nothing about the system browser', () => {
    expect(preferenceForChoice('external')).toBeNull();
  });

  it('remembers nothing about being asked', () => {
    expect(preferenceForChoice('ask')).toBeNull();
  });

  it('round-trips: anything it remembers resolves back to the same action', () => {
    for (const action of ['read', 'browse'] as const) {
      const stored = preferenceForChoice(action) as LinkPreference;
      expect(resolveLinkAction({ readable: true, preference: stored, modifiers: NONE }).action).toBe(
        action,
      );
    }
  });
});
