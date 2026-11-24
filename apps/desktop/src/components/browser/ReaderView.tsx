/**
 * Reader view (#119): a browser tab's article drawn by Astral, not by the page.
 *
 * `BrowserPanelBody` parks the native webview while this is open (a native
 * webview always paints above the DOM) and lays this over the page area.
 * The article's markup is sanitised (`lib/reader.ts`); the user's Text size
 * (#106) and the theme tokens style it; a link opens in the same tab and
 * leaves the reader.
 */

import { type Component, Show, createMemo } from 'solid-js';
import { textScale } from '@astral/uadp-renderer';
import { t } from '../../i18n';
import { readerHtml, readerLinkTarget, type ReaderArticle } from '../../lib/reader';
import { textSize } from '../../store/render-prefs';

/** The toggle in the address bar; only rendered when the page looks like an article. */
export const ReaderButton: Component<{ panelId: string; active: boolean; busy: boolean; onToggle: () => void }> = (props) => (
  <button
    type="button"
    data-reader-toggle={props.panelId}
    aria-pressed={props.active ? 'true' : 'false'}
    aria-label={props.active ? t('browser.reader.exit') : t('browser.reader.enter')}
    title={props.active ? t('browser.reader.exit_tip') : t('browser.reader.enter_tip')}
    disabled={props.busy}
    onMouseDown={(e: MouseEvent) => e.stopPropagation()}
    onClick={() => props.onToggle()}
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: '4px',
      height: '24px',
      padding: '0 8px',
      'border-radius': '12px',
      border: '1px solid var(--border-subtle)',
      background: props.active ? 'var(--accent-bg)' : 'var(--surface-2)',
      color: props.active ? 'var(--accent-text, var(--text-primary))' : 'var(--text-secondary)',
      cursor: props.busy ? 'progress' : 'pointer',
      'font-size': '11px',
      'font-family': 'inherit',
      'flex-shrink': '0',
    }}
  >
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
      <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
    </svg>
    {t('browser.reader.button')}
  </button>
);

export const ReaderView: Component<{
  article: ReaderArticle;
  /** Load the article's images (false: alt text only; see `readerShowsImages`). */
  images: boolean;
  /** Back to the page. */
  onClose: () => void;
  /** An http(s) link was clicked: open it in the tab (the caller closes the reader). */
  onOpenLink: (url: string) => void;
}> = (props) => {
  const body = createMemo(() => readerHtml(props.article, { images: props.images }));
  const meta = () => [props.article.byline, props.article.siteName].filter((x): x is string => !!x).join(' · ');

  function onBodyClick(e: MouseEvent): void {
    const anchor = (e.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;
    // Never let the app's own webview navigate away.
    e.preventDefault();
    const target = readerLinkTarget(anchor.getAttribute('href'));
    if (target) props.onOpenLink(target);
  }

  return (
    <div
      data-reader-view
      role="article"
      lang={props.article.lang ?? undefined}
      style={{
        position: 'absolute',
        top: '6px',
        left: '6px',
        right: '6px',
        bottom: '6px',
        'z-index': '5',
        background: 'var(--surface-1)',
        'border-radius': '6px',
        'overflow-y': 'auto',
        '--uadp-text-scale': String(textScale(textSize())),
      }}
    >
      <div style={{ 'max-width': '680px', margin: '0 auto', padding: '20px 24px 40px' }}>
        <button
          type="button"
          data-reader-back
          onClick={() => props.onClose()}
          style={{
            border: '1px solid var(--border-default)',
            background: 'var(--surface-2)',
            color: 'var(--text-primary)',
            'border-radius': '6px',
            padding: '4px 10px',
            cursor: 'pointer',
            'font-size': 'calc(12px * var(--uadp-text-scale, 1))',
            'font-family': 'inherit',
            'margin-bottom': '16px',
          }}
        >
          {t('browser.reader.back')}
        </button>
        <h1
          data-reader-title
          style={{
            margin: '0 0 8px',
            color: 'var(--text-primary)',
            'font-size': 'calc(26px * var(--uadp-text-scale, 1))',
            'line-height': '1.25',
            'overflow-wrap': 'anywhere',
          }}
        >
          {props.article.title}
        </h1>
        <Show when={meta()}>
          <div data-reader-byline style={{ color: 'var(--text-muted)', 'font-size': 'calc(13px * var(--uadp-text-scale, 1))', 'margin-bottom': '20px' }}>
            {meta()}
          </div>
        </Show>
        <div
          class="agentic-article-body astral-reader-body"
          data-reader-body
          style={{ 'font-size': 'calc(17px * var(--uadp-text-scale, 1))', 'line-height': '1.7', color: 'var(--text-primary)' }}
          onClick={onBodyClick}
          innerHTML={body()}
        />
        <Show when={props.article.truncated || props.article.htmlTruncated}>
          <p data-reader-truncated style={{ color: 'var(--text-muted)', 'font-size': 'calc(12px * var(--uadp-text-scale, 1))' }}>
            {t('browser.reader.truncated')}
          </p>
        </Show>
      </div>
    </div>
  );
};
