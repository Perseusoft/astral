import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { externalRefusal, externalRefusalTip, requestOpenLink } from '../lib/astral-chrome';
import { rt } from '../lib/i18n';

/**
 * Renderer for `uadp:web_result` — a web search result.
 *
 * ## What a click does now, and what it used to do
 *
 * It used to hand the URL to the operating system: `openUrl` from
 * `@tauri-apps/plugin-opener`, straight out to Safari. Beside it was a "Read"
 * button that derived the page into UADP. Both are gone, replaced by one
 * gesture that asks.
 *
 * The button went because the chooser now offers what it offered, in a place
 * where the alternative is visible next to it — a 10px chip in the corner of a
 * card was never going to teach anyone that Astral can read a page, and most
 * people pressed the card. The `openUrl` call went because it was the wrong
 * default on principle: Astral is the browser, and a product that forwards its
 * own search results to a different browser has conceded the thing it exists
 * to do. The OS is still reachable — Alt/Option-click, or the quiet third row
 * in the chooser — it is simply no longer what pressing a result means.
 *
 * The decision itself is not here: this component states the request and the
 * host app resolves it against the user's remembered preference. See
 * `lib/astral-chrome.ts#requestOpenLink` and the app's `lib/link-open.ts`.
 */
export const WebResultComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;

  const title = () => (d().title ?? d().label ?? '') as string;
  const url = () => (d().url ?? '') as string;
  const snippet = () => (d().snippet ?? d().description ?? d().content ?? '') as string;
  // `source_domain` on a web result; `domain` on a derived `uadp:web_page`.
  const domain = () => (d().source_domain ?? d().domain ?? '') as string;
  const faviconUrl = () =>
    (d().favicon_url ?? `https://www.google.com/s2/favicons?domain=${domain()}&sz=32`) as string;

  const displayUrl = () => {
    try {
      const u = new URL(url());
      const path = u.pathname === '/' ? '' : u.pathname;
      return `${u.hostname}${path}`.slice(0, 60);
    } catch { return url().slice(0, 60); }
  };

  /**
   * A search engine's `url` is still a string a third party wrote, and one of
   * the destinations the host can resolve to is the OS handler. So it is judged
   * before the card is drawn, the same way every other link in this package is:
   * a refused result says why in its tooltip instead of being a card that does
   * nothing when pressed.
   */
  const refusal = () => externalRefusal(url());

  const openLink = (e: MouseEvent | KeyboardEvent) => {
    if (refusal()) return;
    void requestOpenLink({
      url: url(),
      title: title(),
      domain: domain(),
      favicon: faviconUrl(),
      readable: true,
      modifiers: {
        altKey: e.altKey,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
      },
    });
  };

  const tip = () =>
    refusal() ? externalRefusalTip(refusal()!, url()) : rt('render.web_result.open_tip');

  return (
    <div
      // The whole card is the control, so it says so and takes focus. It has to
      // be focusable for a second reason beyond the obvious one: the chooser
      // returns focus to whatever raised it, and a `div` that cannot hold focus
      // leaves a keyboard user at the top of the document after pressing
      // Escape — which is the list they were reading, gone.
      role="button"
      tabIndex={refusal() ? -1 : 0}
      aria-disabled={refusal() ? 'true' : undefined}
      title={tip()}
      aria-label={refusal() ? `${title()} — ${tip()}` : undefined}
      style={{
        padding: '14px 16px',
        'border-radius': '12px',
        border: '1px solid rgba(255,255,255,0.04)',
        background: 'rgba(255,255,255,0.02)',
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        cursor: refusal() ? 'not-allowed' : 'pointer',
        transition: 'all 150ms ease',
      }}
      onClick={openLink}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        // Space scrolls a result list by default, which is the opposite of
        // activating the thing under the cursor.
        e.preventDefault();
        openLink(e);
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'rgba(255,255,255,0.05)';
        e.currentTarget.style.borderColor = `${accent()}30`;
        e.currentTarget.style.transform = 'translateY(-1px)';
        e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.2)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'rgba(255,255,255,0.02)';
        e.currentTarget.style.borderColor = 'rgba(255,255,255,0.04)';
        e.currentTarget.style.transform = 'translateY(0)';
        e.currentTarget.style.boxShadow = 'none';
      }}
      data-uadp-type={(d().uadp_type as string) ?? 'uadp:web_result'}
    >
      {/* Source row */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <Show when={faviconUrl()}>
          <img src={faviconUrl()} alt="" style={{ width: '16px', height: '16px', 'border-radius': '4px' }} loading="lazy" />
        </Show>
        <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column' }}>
          <Show when={domain()}>
            <span style={{ 'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', 'font-weight': '500', color: 'var(--text-secondary)' }}>{domain()}</span>
          </Show>
          <Show when={url()}>
            <span style={{ 'font-size': 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-ghost)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{displayUrl()}</span>
          </Show>
        </div>

        {/* The "Read" chip stood here. It is gone: the chooser the card now
            raises offers the UADP read as a full card with a sentence of
            explanation, which is the thing a 10px label could not do.

            The arrow-out glyph that stood beside it is gone too, and that
            matters more than it looks. "↗" means *leaves this application*,
            which is now the one destination a plain press does NOT have, so
            keeping it would have been the card lying about where it goes. The
            open-book glyph says what pressing it actually produces: something
            to read, inside Astral. */}
        <svg
          width="13" height="13" viewBox="0 0 24 24" fill="none"
          stroke={accent()} stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
          aria-hidden="true"
          style={{ 'flex-shrink': '0', opacity: '0.65' }}
        >
          <path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z" />
          <path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" />
        </svg>
      </div>

      {/* Title */}
      <h3 style={{
        'font-size': 'calc(14px * var(--uadp-text-scale, 1))', 'font-weight': '600', color: accent(), margin: '0', 'line-height': '1.35',
        display: '-webkit-box', '-webkit-line-clamp': '2', '-webkit-box-orient': 'vertical', overflow: 'hidden',
      }}>{title()}</h3>

      {/* Snippet */}
      <Show when={snippet()}>
        <p style={{
          'font-size': 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-secondary)', margin: '0', 'line-height': '1.6',
          display: '-webkit-box', '-webkit-line-clamp': '3', '-webkit-box-orient': 'vertical', overflow: 'hidden',
        }}>{snippet()}</p>
      </Show>
    </div>
  );
};
