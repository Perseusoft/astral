import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';

/**
 * Renderer for uadp:web_result — web search results with favicon, domain, title, snippet, and URL.
 */
export const WebResultComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;

  const title = () => (d().title ?? d().label ?? '') as string;
  const url = () => (d().url ?? '') as string;
  const snippet = () => (d().snippet ?? d().description ?? d().content ?? '') as string;
  const domain = () => (d().source_domain ?? '') as string;
  const faviconUrl = () =>
    (d().favicon_url ?? `https://www.google.com/s2/favicons?domain=${domain()}&sz=32`) as string;

  return (
    <div
      style={{
        padding: '12px 14px',
        'border-radius': '8px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        display: 'flex',
        'flex-direction': 'column',
        gap: '4px',
        cursor: 'pointer',
        transition: 'border-color 150ms ease',
      }}
      onClick={() => { if (url()) window.open(url(), '_blank'); }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = accent(); }}
      onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--border-subtle)'; }}
      data-uadp-type="uadp:web_result"
    >
      {/* Source: favicon + domain */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
        <Show when={faviconUrl()}>
          <img
            src={faviconUrl()}
            alt=""
            style={{ width: '14px', height: '14px', 'border-radius': '2px' }}
            loading="lazy"
          />
        </Show>
        <Show when={domain()}>
          <span style={{ 'font-size': '11px', 'font-weight': '500', color: 'var(--text-secondary)' }}>
            {domain()}
          </span>
        </Show>
      </div>

      {/* Title */}
      <h3
        style={{
          'font-size': '14px',
          'font-weight': '500',
          color: accent(),
          margin: '0',
          'line-height': '1.3',
          display: '-webkit-box',
          '-webkit-line-clamp': '2',
          '-webkit-box-orient': 'vertical',
          overflow: 'hidden',
        }}
      >
        {title()}
      </h3>

      {/* Snippet */}
      <Show when={snippet()}>
        <p
          style={{
            'font-size': '12px',
            color: 'var(--text-secondary)',
            margin: '0',
            'line-height': '1.5',
            display: '-webkit-box',
            '-webkit-line-clamp': '2',
            '-webkit-box-orient': 'vertical',
            overflow: 'hidden',
          }}
        >
          {snippet()}
        </p>
      </Show>

      {/* URL */}
      <Show when={url()}>
        <span
          style={{
            'font-size': '10px',
            color: 'var(--text-muted)',
            overflow: 'hidden',
            'text-overflow': 'ellipsis',
            'white-space': 'nowrap',
          }}
        >
          {url().length > 60 ? url().slice(0, 60) + '...' : url()}
        </span>
      </Show>
    </div>
  );
};
