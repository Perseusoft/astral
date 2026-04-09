import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';

/**
 * Renderer for uadp:web_result — web search results.
 * Click opens in system browser via Tauri opener plugin.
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

  const displayUrl = () => {
    try {
      const u = new URL(url());
      const path = u.pathname === '/' ? '' : u.pathname;
      return `${u.hostname}${path}`.slice(0, 60);
    } catch { return url().slice(0, 60); }
  };

  const openLink = async () => {
    const target = url();
    if (!target) return;
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(target);
    } catch {
      window.open(target, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      style={{
        padding: '14px 16px',
        'border-radius': '12px',
        border: '1px solid rgba(255,255,255,0.04)',
        background: 'rgba(255,255,255,0.02)',
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        cursor: 'pointer',
        transition: 'all 150ms ease',
      }}
      onClick={openLink}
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
      data-uadp-type="uadp:web_result"
    >
      {/* Source row */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <Show when={faviconUrl()}>
          <img src={faviconUrl()} alt="" style={{ width: '16px', height: '16px', 'border-radius': '4px' }} loading="lazy" />
        </Show>
        <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column' }}>
          <Show when={domain()}>
            <span style={{ 'font-size': '11px', 'font-weight': '500', color: 'var(--text-secondary)' }}>{domain()}</span>
          </Show>
          <Show when={url()}>
            <span style={{ 'font-size': '9px', color: 'var(--text-ghost)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{displayUrl()}</span>
          </Show>
        </div>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ 'flex-shrink': '0', opacity: '0.5' }}>
          <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
        </svg>
      </div>

      {/* Title */}
      <h3 style={{
        'font-size': '14px', 'font-weight': '600', color: accent(), margin: '0', 'line-height': '1.35',
        display: '-webkit-box', '-webkit-line-clamp': '2', '-webkit-box-orient': 'vertical', overflow: 'hidden',
      }}>{title()}</h3>

      {/* Snippet */}
      <Show when={snippet()}>
        <p style={{
          'font-size': '12px', color: 'var(--text-secondary)', margin: '0', 'line-height': '1.6',
          display: '-webkit-box', '-webkit-line-clamp': '3', '-webkit-box-orient': 'vertical', overflow: 'hidden',
        }}>{snippet()}</p>
      </Show>
    </div>
  );
};
