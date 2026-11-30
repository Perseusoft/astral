import { type Component, For, Show } from 'solid-js';

import { t } from '../../i18n';
import {
  bannerFor,
  devmcpEnabled,
  devmcpSettings,
  disconnectDevMcpClients,
  isTabShared,
  setTabSharedWithAi,
  showsAgentDot,
  toolLabel,
  uploadFilesText,
  streamSendNoticesFor,
  uploadNoticesFor,
} from '../../store/devmcp';
import { stopAllBrowserTurns } from '../../store/browser-agent';

/**
 * Developer mode on a panel: the share switch, the "an agent can reach this"
 * dot, and the "an agent is acting here" banner.
 *
 * All three are panel **chrome**, laid out in the header or directly under it
 * — never floated over the body. A browser or streaming panel's body is a
 * native webview, which paints above every DOM element (see
 * `store/native-occlusion.ts`); anything absolutely positioned over it would
 * be drawn underneath the page. The banner is in normal flow instead, so the
 * placeholder below it shrinks, its ResizeObserver fires, and the webview is
 * moved down to make room.
 *
 * Each takes the panel's **tab id**: a browser panel's own id, a mounted
 * streaming service's `streaming-app-<svc>`; `null` while it has none.
 */

const AGENT = '#8b5cf6';

/**
 * "Share with AI", in a browser panel's header.
 *
 * Only while Developer mode is on, and only for browser panels: Rust's
 * `tab_reachable` ignores the share flag on streaming surfaces (they are
 * reachable only with the `browser_and_streaming` scope), so a switch there
 * would claim something it does not do. In the wider scopes every browser
 * panel is reachable anyway, and the switch says so by showing as shared and
 * not being pressable.
 */
export const DevShareToggle: Component<{ tabId: string | null; compact?: boolean }> = (props) => {
  const scope = () => devmcpSettings()?.scope ?? 'shared';
  const widened = () => scope() !== 'shared';
  const shared = () => !!props.tabId && (widened() || isTabShared(props.tabId));
  return (
    <Show when={devmcpEnabled() && props.tabId}>
      <button
        type="button"
        data-devmcp-share={props.tabId!}
        data-compact={props.compact ? 'true' : undefined}
        aria-label={t(shared() ? 'devmcp.share.on' : 'devmcp.share.off')}
        aria-pressed={shared()}
        disabled={widened()}
        title={widened() ? t(`devmcp.scope.${scope()}_note`) : t(shared() ? 'devmcp.share.on_tip' : 'devmcp.share.off_tip')}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={() => {
          if (props.tabId && !widened()) void setTabSharedWithAi(props.tabId, !shared());
        }}
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '4px',
          height: '22px',
          padding: props.compact ? '0 6px' : '0 7px',
          'margin-right': '4px',
          'border-radius': '999px',
          border: `1px solid ${shared() ? `${AGENT}88` : 'var(--border-subtle)'}`,
          background: shared() ? `${AGENT}1a` : 'transparent',
          color: shared() ? AGENT : 'var(--text-muted)',
          'font-size': '10px',
          'font-weight': '600',
          'font-family': 'inherit',
          cursor: widened() ? 'default' : 'pointer',
          'white-space': 'nowrap',
          'flex-shrink': '0',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="8" width="16" height="12" rx="3" />
          <path d="M12 8V4M8 14h.01M16 14h.01" />
        </svg>
        <Show when={!props.compact}>{t(shared() ? 'devmcp.share.on' : 'devmcp.share.off')}</Show>
      </button>
    </Show>
  );
};

/** Next to the title: a client is connected and can reach this tab right now. */
export const DevAgentDot: Component<{ tabId: string | null }> = (props) => (
  <Show when={props.tabId && showsAgentDot(props.tabId)}>
    <span
      data-devmcp-dot={props.tabId!}
      title={t('devmcp.dot.tip')}
      aria-label={t('devmcp.dot.tip')}
      role="img"
      style={{
        width: '7px',
        height: '7px',
        'border-radius': '50%',
        background: AGENT,
        'box-shadow': `0 0 0 3px ${AGENT}33`,
        'flex-shrink': '0',
      }}
    />
  </Show>
);

/**
 * Under the header, while an agent has acted on this tab in the last few
 * seconds (`BANNER_IDLE_MS`): who, the last tool, and Stop — which
 * disconnects every agent, the only stop Rust offers for MCP clients. When
 * Astral's own chat is acting, Stop ends the chat's turn instead.
 */
export const DevActivityBanner: Component<{ tabId: string | null }> = (props) => {
  const banner = () => (props.tabId ? bannerFor(props.tabId) : null);
  return (
    <Show when={banner()}>
      {(b) => (
        <div
          role="status"
          data-devmcp-banner={props.tabId!}
          class="astral-chrome astral-chrome-strip"
          style={{
            display: 'flex',
            'align-items': 'center',
            gap: '8px',
            'padding-block': '4px',
            'border-bottom': `1px solid ${AGENT}44`,
            background: `${AGENT}14`,
            'flex-shrink': '0',
            animation: 'actionbar-in 150ms ease',
          }}
        >
          <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: AGENT, 'flex-shrink': '0' }} />
          <span style={{ 'font-size': '11px', 'font-weight': '600', color: AGENT, 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': '0' }}>
            {t('devmcp.banner.controlling', { client: b().client ?? t('devmcp.banner.someone') })}
          </span>
          <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', flex: '1', 'min-width': '0' }}>
            {t('devmcp.banner.last_tool', { tool: toolLabel(b().tool) })}
            {b().detail ? ` · ${uploadFilesText(b().detail!.files)} → ${b().detail!.origin}` : ''}
            {b().ok ? '' : ` · ${t('devmcp.banner.failed')}`}
          </span>
          <button
            type="button"
            data-devmcp-stop
            title={b().chat ? t('browse.banner.stop_tip') : t('devmcp.banner.stop_tip')}
            onMouseDown={(e: MouseEvent) => e.stopPropagation()}
            // Astral's chat: stop its turn, and leave any MCP agent connected.
            onClick={() => void (b().chat ? stopAllBrowserTurns() : disconnectDevMcpClients().catch(() => {}))}
            style={{
              height: '20px',
              padding: '0 8px',
              'border-radius': '6px',
              border: '1px solid rgba(239,68,68,0.45)',
              background: 'rgba(239,68,68,0.10)',
              color: '#ef4444',
              'font-size': '10px',
              'font-weight': '700',
              'font-family': 'inherit',
              cursor: 'pointer',
              'flex-shrink': '0',
            }}
          >
            {t('devmcp.banner.stop')}
          </button>
        </div>
      )}
    </Show>
  );
};

/**
 * Under the header: files an agent is putting into this page (#151). Astral's
 * own chrome, because a page can hide the in-page cue and must not be able to
 * hide this. Shown whatever the cue setting is, for `UPLOAD_NOTICE_MS`; several
 * uploads stack, the newest last. Names and sizes only, never a path.
 */
export const DevUploadNotice: Component<{ tabId: string | null }> = (props) => {
  const notices = () => (props.tabId ? uploadNoticesFor(props.tabId) : []);
  const sends = () => (props.tabId ? streamSendNoticesFor(props.tabId) : []);
  return (
    <Show when={notices().length > 0 || sends().length > 0}>
      <div
        role="status"
        aria-live="polite"
        data-devmcp-upload={props.tabId!}
        class="astral-chrome astral-chrome-strip"
        style={{
          display: 'flex',
          'flex-direction': 'column',
          gap: '2px',
          'padding-block': '4px',
          'border-bottom': `1px solid ${AGENT}44`,
          background: `${AGENT}14`,
          'flex-shrink': '0',
        }}
      >
        <For each={notices()}>
          {(n) => (
            <span data-devmcp-upload-row style={{ 'font-size': '11px', 'font-weight': '600', color: AGENT, 'overflow-wrap': 'anywhere' }}>
              {t('devmcp.upload.notice', {
                client: n.client ?? t('devmcp.banner.someone'),
                files: uploadFilesText(n.files),
                origin: n.origin,
              })}
            </span>
          )}
        </For>
        <For each={sends()}>
          {(n) => (
            <span data-devmcp-stream-send-row style={{ 'font-size': '11px', 'font-weight': '600', color: AGENT, 'overflow-wrap': 'anywhere' }}>
              {t('devmcp.streamsend.notice', { client: n.client ?? t('devmcp.banner.someone'), host: n.host, size: n.size })}
            </span>
          )}
        </For>
      </div>
    </Show>
  );
};
