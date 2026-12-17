import { type Component, type JSX, Show, For, createSignal, createMemo, createUniqueId, createEffect, onCleanup } from 'solid-js';
import { dataStore, type FloatingPanel } from '../../store/data';
import { attachPanel, isDetached } from '../../store/tabwin';
import { panelTabs } from '../../lib/browser-tabs';
import { panelDisplayTitle, panelMeta, panelTooltip } from '../../store/browser-tabs';
import { Favicon } from '../browser/Favicon';
import { PrivateIcon } from '../../lib/icons';
import { isPrivateProfile } from '../../lib/private-browsing';
import { notesStore, type NoteItem } from '../../store/notes';
import { SERVICE_COLORS } from '@astral/uadp-core';
import { t } from '../../i18n';
import { formatDate } from '../../lib/format-locale';
import { streamingMediaControl, type StreamingNowPlaying } from '../../lib/commands';
import { streamingNowPlaying } from '../../store/streaming-media';
import { BrandMark } from '../shell/BrandMark';
import { pluginPlayback, pluginsStore } from '../../store/plugins';
import { profileOf, statusLabelKey } from '../../lib/plugin-types';
import { devmcpClientConnected, devmcpEnabled } from '../../store/devmcp';
import { openTestsPanel, savedTests } from '../../store/saved-tests';
import { localServicesSnapshot, openServicesPanel } from '../../store/local-services';
import { openRequestsPanel } from '../../store/requests';
import { lastRunGlyph } from '../../lib/saved-tests';
import { BookmarksSection } from '../bookmarks/BookmarksSection';
import { motionReduced } from '../../store/render-prefs';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { openSettingsTab } from '../../lib/connector-intents';
import { IconTile, LibraryRow, SectionLabel, onSidebarKeyDown, rowIconButton } from './sidebar-parts';

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Mini toast for clipboard copy feedback — positioned near click */
const [toastMsg, setToastMsg] = createSignal('');
const [toastPos, setToastPos] = createSignal({ x: 0, y: 0 });
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showToast(msg: string, e?: MouseEvent) {
  if (toastTimer) clearTimeout(toastTimer);
  if (e) {
    let x = e.clientX;
    let y = e.clientY;
    // A keyboard activation (Enter/Space) reports 0,0: place the toast at the row.
    if (x === 0 && y === 0 && e.currentTarget instanceof HTMLElement) {
      const rect = e.currentTarget.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
    setToastPos({ x, y: y - 30 });
  }
  setToastMsg(msg);
  toastTimer = setTimeout(() => setToastMsg(''), 1400);
}

function formatTimeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return t('time.just_now');
  if (mins < 60) return t('time.ago_m', { n: String(mins) });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('time.ago_h', { n: String(hrs) });
  const days = Math.floor(hrs / 24);
  if (days < 7) return t('time.ago_d', { n: String(days) });
  return formatDate(ts, { year: 'numeric', month: 'numeric', day: 'numeric' });
}

/** Group label key + icon per panel kind / content type. `label` is an i18n key. */
const GROUP_META: Record<string, { label: string; icon: string }> = {
  article:   { label: 'group.article',    icon: 'M4 19.5v-15A2.5 2.5 0 016.5 2H20v20H6.5a2.5 2.5 0 010-5H20' },
  video:     { label: 'group.video',      icon: 'M23 7l-7 5 7 5V7zM14 5H3a2 2 0 00-2 2v10a2 2 0 002 2h11' },
  music:     { label: 'group.music',       icon: 'M9 18V5l12-2v13M9 18c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3z' },
  social:    { label: 'group.social',      icon: 'M17 2.1l4 4-4 4M3 12.2h16M7 21.9l-4-4 4-4' },
  finance:   { label: 'group.finance',     icon: 'M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6' },
  email:     { label: 'group.email',       icon: 'M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2zM22 6l-10 7L2 6' },
  product:   { label: 'group.product',    icon: 'M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0' },
  synthesis: { label: 'group.synthesis',  icon: 'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8' },
  detail:    { label: 'group.detail',     icon: 'M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2zM22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z' },
  calendar:  { label: 'group.calendar',    icon: 'M19 4H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zM16 2v4M8 2v4M3 10h18' },
  food:      { label: 'group.food',        icon: 'M18 8h1a4 4 0 010 8h-1M2 8h16v9a4 4 0 01-4 4H6a4 4 0 01-4-4V8zM6 1v3M10 1v3M14 1v3' },
  other:     { label: 'group.other',       icon: 'M4 6h16M4 12h16M4 18h16' },
};

/** Detect content type from a panel — mirrors FloatingPanel logic. */
function panelGroup(p: FloatingPanel): string {
  if (p.kind === 'synthesis') return 'synthesis';
  if (p.kind === 'detail') return 'detail';
  const item = p.items[0];
  if (!item) return 'other';
  const d = item.data as any;
  const ut = item.uadpType ?? '';
  if (ut.includes('article') || ut.includes('news') || d.body_md || d.body_markdown || d.headline) return 'article';
  if (ut.includes('video') || d.youtube_url) return 'video';
  if (ut.includes('track') || d.artist) return 'music';
  if (ut.includes('post') || (d.body && d.author)) return 'social';
  if (ut.includes('transaction') || d.balance !== undefined) return 'finance';
  if (ut.includes('email') || (d.subject && d.sender)) return 'email';
  if (ut.includes('product') || d.price !== undefined) return 'product';
  if (ut.includes('calendar')) return 'calendar';
  if (ut.includes('food') || ut.includes('restaurant')) return 'food';
  return 'other';
}

/**
 * The panel the sidebar row stands for, popped back onto the canvas from the
 * sidebar's side. Shared by a row's click and its restore button.
 */
function popIn(panelId: string): void {
  // The system setting and the app's own "Reduce motion" both turn it off.
  if (motionReduced()) return;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-panel-id="${panelId}"]`) as HTMLElement | null;
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = 'scale(0.3) translateX(-60vw)';
    el.style.opacity = '0';
    requestAnimationFrame(() => {
      el.style.transition = 'transform 350ms cubic-bezier(0.22, 1, 0.36, 1), opacity 250ms ease';
      el.style.transform = 'scale(1) translateX(0)';
      el.style.opacity = '1';
      setTimeout(() => { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; }, 380);
    });
  });
}

/**
 * A mounted streaming service. These get their own STREAMING section and are
 * kept out of the content-type groups: a streaming panel has no items, so
 * `panelGroup` would file every one of them under OTHER next to web panels.
 */
export function isStreamingPanel(p: FloatingPanel): boolean {
  return p.kind === 'streaming' && !!p.streamingServiceId;
}

/**
 * What the given streaming panel is playing, or `null`.
 *
 * Rust reports one now-playing at a time, so this is that one when it belongs
 * to this panel's service and to a **mounted** surface — the same service open
 * as its own app window is a different surface and not this panel.
 */
export function panelNowPlaying(panel: FloatingPanel): StreamingNowPlaying | null {
  const np = streamingNowPlaying();
  if (!np || np.surface !== 'mounted' || np.serviceId !== panel.streamingServiceId) return null;
  return np;
}

/** The sidebar's filter text. Module-level so every section reads the same one. */
const [filter, setFilter] = createSignal('');
const needle = () => filter().trim().toLowerCase();
const matches = (...texts: (string | null | undefined)[]): boolean => {
  const n = needle();
  return !n || texts.some((x) => (x ?? '').toLowerCase().includes(n));
};

/** An eye with a slash: a panel that is hidden from the canvas. */
const HIDDEN_ICON = 'M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19M14.12 14.12a3 3 0 11-4.24-4.24M1 1l22 22';

/**
 * One open panel: a button that focuses it (or restores it), then hide/restore
 * and close as 24px targets that show on hover and focus. The row is a div
 * because a button cannot contain buttons; the main control is a real button, so
 * Enter and Space work without any key handling here.
 */
const PanelRow: Component<{
  panel: FloatingPanel;
  /** Drawn where the service tile goes. Defaults to the content-type tile. */
  leading?: JSX.Element;
  /** Drawn under the title, like what a streaming service is playing. */
  secondary?: JSX.Element;
  /** Drawn before the hide/close buttons, outside the main button. */
  trailing?: JSX.Element;
}> = (props) => {
  const panel = props.panel;
  const color = SERVICE_COLORS[panel.serviceId] || 'var(--accent)';
  // A browser panel's page is in its own window (#165) only with its one tab (#214).
  const detachedTab = (): string | null => {
    if (panel.kind !== 'browser') return isDetached(panel.id) ? panel.id : null;
    const tabs = panelTabs(panel);
    return tabs.length === 1 && isDetached(tabs[0]!.id) ? tabs[0]!.id : null;
  };
  const off = () => !!(panel.hidden || panel.minimized || detachedTab());
  // A private (ephemeral profile) panel keeps its violet look here too (#213); muted while hidden.
  const isPrivate = () => panel.kind === 'browser' && isPrivateProfile(panel.browserProfile);
  const privateTint = (token: string) => (panel.hidden ? `color-mix(in srgb, ${token} 45%, transparent)` : token);
  const activate = () => {
    if (panel.hidden) {
      dataStore.showPanel(panel.id);
    } else if (panel.minimized) {
      dataStore.toggleMinimize(panel.id);
    }
    dataStore.bringToFront(panel.id);
    // Animate pop-in from sidebar
    popIn(panel.id);
  };
  return (
    <div
      data-workspace-panel={panel.id}
      data-ws-row
      data-ws-off={off() ? 'true' : undefined}
      data-ws-private={isPrivate() ? 'true' : undefined}
      style={{
        display: 'flex', 'align-items': 'center', gap: 'var(--space-1)',
        margin: '0 var(--space-2)', 'min-height': '32px', 'border-radius': 'var(--radius-md)',
        ...(isPrivate()
          ? { background: privateTint('var(--private-bg)'), border: `1px solid ${privateTint('var(--private-border)')}` }
          : {}),
      }}
    >
      <button
        type="button"
        data-ws-nav
        title={panel.kind === 'browser' ? panelTooltip(panel) : t('workspace.focus_panel')}
        onClick={activate}
        style={{
          flex: '1', 'min-width': '0', 'min-height': '32px',
          display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
          padding: '0 0 0 var(--space-2)', background: 'none', border: 'none',
          'border-radius': 'var(--radius-md)', cursor: 'pointer', 'text-align': 'left',
          'font-family': 'inherit', color: off() ? 'var(--text-muted)' : 'var(--text-primary)',
        }}
      >
        {panel.hidden
          ? <IconTile color="var(--text-muted)" path={HIDDEN_ICON} />
          : (props.leading ?? (
            <Favicon
              src={panelMeta(panel)?.favicon}
              size={20}
              radius="var(--radius-sm)"
              fallback={<IconTile color={color} path={(GROUP_META[panelGroup(panel)] ?? GROUP_META.other).icon} />}
            />
          ))}
        <span style={{ flex: '1', 'min-width': '0' }}>
          <span style={{
            display: 'block', 'font-size': 'var(--font-ui)', 'font-weight': '500',
            overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
          }}>
            <Show when={isPrivate()}>
              <span
                data-ws-private-marker={panel.id}
                role="img"
                title={t('profile.badge.ephemeral')}
                aria-label={t('profile.badge.ephemeral')}
                style={{ display: 'inline-flex', 'vertical-align': '-2px', 'margin-right': '5px', color: 'var(--private)', opacity: panel.hidden ? '0.6' : '1' }}
              >
                <PrivateIcon size={12} />
              </span>
            </Show>
            {panelDisplayTitle(panel)}
            <Show when={panel.kind === 'browser' && panelTabs(panel).length > 1}>
              <span
                data-ws-tab-count={panel.id}
                aria-label={t('workspace.tab_count', { count: String(panelTabs(panel).length) })}
                title={t('workspace.tab_count', { count: String(panelTabs(panel).length) })}
                style={{ 'margin-left': '6px', 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)' }}
              >
                {panelTabs(panel).length}
              </span>
            </Show>
          </span>
          {props.secondary}
          <Show when={detachedTab()}>
            <span
              data-ws-detached={panel.id}
              style={{
                display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': 'var(--font-caption)',
                'font-weight': '400', color: 'var(--text-muted)',
              }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              </svg>
              {t('workspace.detached')}
            </span>
          </Show>
        </span>
        <Show when={panel.hidden}>
          <span style={{ 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)' }}>{t('workspace.hidden')}</span>
        </Show>
      </button>
      {props.trailing}
      <Show when={detachedTab()}>
        <button
          type="button"
          data-ws-return={panel.id}
          onClick={() => void attachPanel(detachedTab() ?? panel.id).catch((e) => console.warn('[tabwin] attach failed:', e))}
          title={t('workspace.return_to_canvas')}
          aria-label={t('workspace.return_to_canvas')}
          style={{ ...rowIconButton, color: 'var(--accent-text)' }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 21 14 10M3 15v6h6M21 3v6a2 2 0 0 1-2 2h-6" />
          </svg>
        </button>
      </Show>
      <span data-ws-actions style={{ display: 'inline-flex', 'padding-right': 'var(--space-1)' }}>
        {/* Hide / restore */}
        <button
          type="button"
          onClick={() => {
            if (panel.hidden) {
              dataStore.showPanel(panel.id);
              popIn(panel.id);
            } else {
              dataStore.hidePanel(panel.id);
            }
          }}
          title={panel.hidden ? t('workspace.restore') : t('workspace.hide')}
          aria-label={panel.hidden ? t('workspace.restore') : t('workspace.hide')}
          style={{ ...rowIconButton, color: panel.hidden ? 'var(--accent-text)' : 'var(--text-muted)' }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            {panel.hidden
              ? <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              : <path d="M5 12h14" />
            }
          </svg>
        </button>
        {/* Close permanently */}
        <button
          type="button"
          onClick={() => dataStore.closePanel(panel.id)}
          title={t('workspace.close')}
          aria-label={t('workspace.close')}
          style={rowIconButton}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </span>
    </div>
  );
};

/** A row of a streaming panel: the service's brand tile, and what it is playing. */
const StreamingRow: Component<{ panel: FloatingPanel }> = (props) => {
  const np = () => panelNowPlaying(props.panel);
  const serviceId = props.panel.streamingServiceId ?? '';
  return (
    <PanelRow
      panel={props.panel}
      leading={<BrandMark seed={serviceId} size={20} />}
      secondary={
        <Show when={np()}>
          {(item) => (
            <span
              data-workspace-now-playing={serviceId}
              style={{
                display: 'block', 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)',
                overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
              }}
            >
              {item().artist ? `${item().title} · ${item().artist}` : item().title}
            </span>
          )}
        </Show>
      }
      trailing={
        <Show when={np()}>
          {(item) => {
            const label = () => t(item().playing ? 'workspace.streaming_pause' : 'workspace.streaming_play', { service: item().serviceName });
            return (
              <button
                type="button"
                data-workspace-playing={item().playing ? 'true' : 'false'}
                onClick={() => {
                  streamingMediaControl(item().serviceId, 'toggle').catch((error) => {
                    console.warn(`[media] toggle on ${item().serviceId} failed:`, error);
                  });
                }}
                title={label()}
                aria-label={label()}
                style={{ ...rowIconButton, color: item().playing ? 'var(--accent-text)' : 'var(--text-muted)' }}
              >
                <Show
                  when={item().playing}
                  fallback={
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  }
                >
                  {/* Equalizer bars: playing. */}
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="3" y="9" width="4" height="12" rx="1" />
                    <rect x="10" y="4" width="4" height="17" rx="1" />
                    <rect x="17" y="12" width="4" height="9" rx="1" />
                  </svg>
                </Show>
              </button>
            );
          }}
        </Show>
      }
    />
  );
};

/**
 * STREAMING: the mounted services, and nothing else. Absent when no service is
 * mounted: there is nothing to teach with a placeholder, and an empty section is
 * noise above the panels that do exist.
 */
const StreamingSection: Component<{ collapsed: boolean; onToggle: () => void }> = (props) => {
  const panels = createMemo(() => dataStore.panels.filter((p) => isStreamingPanel(p) && matches(p.title, p.streamingServiceId)));
  const regionId = createUniqueId();
  return (
    <Show when={panels().length > 0}>
      <div data-workspace-group="streaming" style={{ 'margin-top': 'var(--space-2)' }}>
        <SectionLabel
          section="streaming"
          label={t('workspace.streaming')}
          count={panels().length}
          open={!props.collapsed}
          onToggle={props.onToggle}
          controls={regionId}
        />
        <div id={regionId}>
          <Show when={!props.collapsed}>
            <For each={panels()}>{(panel) => <StreamingRow panel={panel} />}</For>
          </Show>
        </div>
      </div>
    </Show>
  );
};

/** A plug, for the PLUGINS rows. */
const PLUGINS_ICON = 'M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4';

const STATUS_DOT: Record<string, string> = {
  connected: 'var(--success)',
  discovered: 'var(--info)',
  pairing: 'var(--info)',
  unauthorized: 'var(--danger)',
  unreachable: 'var(--danger)',
  absent: 'var(--text-muted)',
};

/**
 * PLUGINS: local apps Astral knows (docs/Astral_Plugins.md §7). One row per
 * plugin, not per panel: a click opens (or brings forward) its panel, which
 * says "not open · Open" itself when the app is closed, the normal case half
 * the time, so the row stays calm. Absent when Rust knows no plugin at all.
 */
const PluginsSection: Component<{ collapsed: boolean; onToggle: () => void }> = (props) => {
  const plugins = () => pluginsStore.list().filter((p) => matches(p.name));
  const regionId = createUniqueId();
  return (
    <Show when={plugins().length > 0}>
      <div data-workspace-group="plugins" style={{ 'margin-top': 'var(--space-2)' }}>
        <SectionLabel
          section="plugins"
          label={t('workspace.plugins')}
          count={plugins().length}
          open={!props.collapsed}
          onToggle={props.onToggle}
          controls={regionId}
        />
        <div id={regionId}>
          <Show when={!props.collapsed}>
            <For each={plugins()}>
              {(p) => {
                const np = () => pluginPlayback(p.id);
                return (
                  <div data-ws-row style={{ display: 'flex', margin: '0 var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
                    <button
                      type="button"
                      data-ws-nav
                      data-workspace-plugin={p.id}
                      onClick={() => dataStore.openPluginPanel(p.id, p.name)}
                      title={t(statusLabelKey(p.status))}
                      style={{
                        flex: '1', 'min-width': '0', 'min-height': '32px', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
                        padding: '0 var(--space-2)', background: 'none', border: 'none', 'border-radius': 'var(--radius-md)',
                        cursor: 'pointer', color: 'var(--text-primary)', 'text-align': 'left', 'font-family': 'inherit',
                      }}
                    >
                      <IconTile color="var(--accent)" path={PLUGINS_ICON} />
                      <span style={{ flex: '1', 'min-width': '0' }}>
                        <span style={{ display: 'block', 'font-size': 'var(--font-ui)', 'font-weight': '500', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                          {p.name}
                        </span>
                        <Show when={np()?.item}>
                          {(item) => (
                            <span style={{ display: 'block', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                              {item().artist ? `${item().title} · ${item().artist}` : item().title}
                            </span>
                          )}
                        </Show>
                      </span>
                      <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t(profileOf(p.type).labelKey)}</span>
                      <span
                        role="img"
                        aria-label={t(statusLabelKey(p.status))}
                        style={{ width: '6px', height: '6px', 'border-radius': '50%', background: STATUS_DOT[p.status] ?? 'var(--text-muted)', 'flex-shrink': '0' }}
                      />
                    </button>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </div>
    </Show>
  );
};

/** A flask, for the TESTS row. */
const TESTS_ICON = 'M9 3h6M10 3v6L4.5 18.5A2 2 0 006.2 21.5h11.6a2 2 0 001.7-3L14 9V3M7.5 15h9';

/**
 * TESTS: one row that opens (or brings forward) the saved-tests panel
 * (issue #32). A developer feature (#158): shown only while Developer mode is
 * on, whether or not the panel exists or saved tests are listed.
 */
const testsPanel = () => dataStore.panels.find((p) => p.kind === 'tests') ?? null;
/** Whether the Tests row is drawn (and so counts as a filter result). */
const testsRowVisible = () =>
  devmcpEnabled() && matches(t('tests.title'));
const TestsSection: Component = () => {
  const panel = testsPanel;
  const visible = testsRowVisible;
  const failing = () => savedTests.list().filter((x) => x.lastRun?.status === 'failed').length;
  return (
    <Show when={visible()}>
      <div data-workspace-group="tests" style={{ 'margin-top': 'var(--space-2)' }}>
        <div data-ws-row style={{ display: 'flex', margin: '0 var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
          <button
            type="button"
            data-ws-nav
            data-workspace-tests
            onClick={() => openTestsPanel()}
            title={t('tests.open_panel')}
            style={{
              flex: '1', 'min-width': '0', 'min-height': '32px', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
              padding: '0 var(--space-2)', background: 'none', border: 'none', 'border-radius': 'var(--radius-md)', cursor: 'pointer',
              color: panel()?.hidden || panel()?.minimized ? 'var(--text-muted)' : 'var(--text-primary)',
              'font-family': 'inherit', 'font-size': 'var(--font-ui)', 'font-weight': '500', 'text-align': 'left',
            }}
          >
            <IconTile color="var(--success)" path={TESTS_ICON} />
            <span style={{ flex: '1', 'min-width': '0' }}>{t('tests.title')}</span>
            <span style={{ 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)' }}>
              <Show when={failing() > 0} fallback={savedTests.list().length || ''}>
                <span title={t('tests.failing', { n: String(failing()) })} style={{ color: 'var(--danger)' }}>{lastRunGlyph('failed')} {failing()}</span>
              </Show>
            </span>
          </button>
        </div>
      </div>
    </Show>
  );
};

/** A plug, for the LOCAL SERVICES row. */
const SERVICES_ICON = 'M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0V8zM12 18v4';

/** Local services (#172): one row under Tests, a developer feature like it. */
const servicesPanel = () => dataStore.panels.find((p) => p.kind === 'services') ?? null;
const servicesRowVisible = () => devmcpEnabled() && matches(t('services.title'));
const ServicesSection: Component = () => {
  const panel = servicesPanel;
  const count = () => localServicesSnapshot()?.services.filter((s) => s.relevant).length ?? 0;
  return (
    <Show when={servicesRowVisible()}>
      <div data-workspace-group="services" style={{ 'margin-top': 'var(--space-2)' }}>
        <div data-ws-row style={{ display: 'flex', margin: '0 var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
          <button
            type="button"
            data-ws-nav
            data-workspace-services
            onClick={() => openServicesPanel()}
            title={t('services.open_panel')}
            style={{
              flex: '1', 'min-width': '0', 'min-height': '32px', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
              padding: '0 var(--space-2)', background: 'none', border: 'none', 'border-radius': 'var(--radius-md)', cursor: 'pointer',
              color: panel()?.hidden || panel()?.minimized ? 'var(--text-muted)' : 'var(--text-primary)',
              'font-family': 'inherit', 'font-size': 'var(--font-ui)', 'font-weight': '500', 'text-align': 'left',
            }}
          >
            <IconTile color="var(--info, var(--success))" path={SERVICES_ICON} />
            <span style={{ flex: '1', 'min-width': '0' }}>{t('services.title')}</span>
            <span style={{ 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)' }}>{count() || ''}</span>
          </button>
        </div>
      </div>
    </Show>
  );
};

/** An arrow out of a box (send), for the REQUESTS row. */
const REQUESTS_ICON = 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z';

/** Requests (#173): one row under Local services, a developer feature like it. */
const requestsPanel = () => dataStore.panels.find((p) => p.kind === 'requests') ?? null;
const requestsRowVisible = () => devmcpEnabled() && matches(t('requests.title'));
const RequestsSection: Component = () => {
  const panel = requestsPanel;
  return (
    <Show when={requestsRowVisible()}>
      <div data-workspace-group="requests" style={{ 'margin-top': 'var(--space-2)' }}>
        <div data-ws-row style={{ display: 'flex', margin: '0 var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
          <button
            type="button"
            data-ws-nav
            data-workspace-requests
            onClick={() => openRequestsPanel()}
            title={t('requests.open_panel')}
            style={{
              flex: '1', 'min-width': '0', 'min-height': '32px', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
              padding: '0 var(--space-2)', background: 'none', border: 'none', 'border-radius': 'var(--radius-md)', cursor: 'pointer',
              color: panel()?.hidden || panel()?.minimized ? 'var(--text-muted)' : 'var(--text-primary)',
              'font-family': 'inherit', 'font-size': 'var(--font-ui)', 'font-weight': '500', 'text-align': 'left',
            }}
          >
            <IconTile color="var(--info, var(--success))" path={REQUESTS_ICON} />
            <span style={{ flex: '1', 'min-width': '0' }}>{t('requests.title')}</span>
          </button>
        </div>
      </div>
    </Show>
  );
};

const SETTINGS_ICON = 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6';

const WorkspaceSidebar: Component<Props> = (props) => {
  const [collapsedGroups, setCollapsedGroups] = createSignal<Set<string>>(new Set());
  const openRegion = createUniqueId();
  const libraryRegion = createUniqueId();
  onCleanup(() => setFilter(''));
  // The component stays mounted while the sidebar is closed, so onCleanup alone
  // would keep a stale filter: clear it when the sidebar closes.
  createEffect(() => {
    if (!props.open) setFilter('');
  });

  const grouped = createMemo(() => {
    const groups: Record<string, FloatingPanel[]> = {};
    for (const panel of dataStore.panels) {
      if (isStreamingPanel(panel)) continue;
      // A plugin's panel is reached from the PLUGINS section's row for it.
      if (panel.kind === 'plugin') continue;
      // So is the Tests panel, from the TESTS row.
      if (panel.kind === 'tests' || panel.kind === 'services' || panel.kind === 'requests') continue;
      // The name the row shows (a browser panel's page title), and the panel's own.
      if (!matches(panelDisplayTitle(panel), panel.title)) continue;
      const g = panelGroup(panel);
      if (!groups[g]) groups[g] = [];
      groups[g].push(panel);
    }
    // Sort: synthesis first, then by group label
    return Object.entries(groups).sort(([a], [b]) => {
      if (a === 'synthesis') return -1;
      if (b === 'synthesis') return 1;
      return (GROUP_META[a]?.label ?? a).localeCompare(GROUP_META[b]?.label ?? b);
    });
  });
  const openCount = () => grouped().reduce((n, [, panels]) => n + panels.length, 0);
  /** Sub-headings by type only when there is more than one type to tell apart. */
  const showSubgroups = () => grouped().length > 1;

  const toggleGroup = (g: string) => {
    const s = new Set(collapsedGroups());
    s.has(g) ? s.delete(g) : s.add(g);
    setCollapsedGroups(s);
  };

  const noResults = () =>
    needle() !== '' &&
    grouped().length === 0 &&
    !dataStore.panels.some((p) => isStreamingPanel(p) && matches(p.title, p.streamingServiceId)) &&
    !pluginsStore.list().some((p) => matches(p.name)) &&
    !notesStore.items.some((i) => matches(i.title, i.content, i.sourceTitle)) &&
    !testsRowVisible() &&
    !servicesRowVisible();

  return (
    <Show when={props.open}>
      <div
        class="animate-slide-right"
        data-workspace-sidebar
        data-native-shell
        onKeyDown={onSidebarKeyDown}
        style={{
          width: '260px',
          'flex-shrink': '0',
          display: 'flex',
          'flex-direction': 'column',
          background: 'var(--bg)',
          'border-right': '1px solid var(--border-subtle)',
          overflow: 'hidden',
          // Match ChatPanel — stack above any FloatingPanel HTML
          'z-index': '1000',
          position: 'relative',
        }}
      >
        {/* Header */}
        <div style={{
          padding: 'var(--space-3) var(--space-3) var(--space-2) var(--space-4)',
          display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
        }}>
          <h2 style={{ margin: '0', 'font-size': '13px', 'font-weight': '600', color: 'var(--text-primary)', 'line-height': '1.3' }}>
            {t('topbar.workspace')}
          </h2>
          <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', flex: '1', 'font-variant-numeric': 'tabular-nums' }}>
            {dataStore.panels.filter((p) => (p.kind !== 'tests' && p.kind !== 'services' && p.kind !== 'requests') || devmcpEnabled()).length}
          </span>
          <button
            type="button"
            onClick={props.onClose}
            title={t('workspace.close_sidebar')}
            aria-label={t('workspace.close_sidebar')}
            style={{ ...rowIconButton, width: '28px', height: '28px' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Filter */}
        <div style={{ padding: '0 var(--space-3) var(--space-2)', position: 'relative' }}>
          <svg
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2" aria-hidden="true"
            style={{ position: 'absolute', left: '22px', top: '9px', 'pointer-events': 'none' }}
          >
            <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
          </svg>
          <input
            type="search"
            data-workspace-filter
            aria-label={t('workspace.filter_label')}
            placeholder={t('workspace.filter')}
            value={filter()}
            spellcheck={false}
            onInput={(e) => setFilter(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter()) {
                e.preventDefault();
                setFilter('');
              }
            }}
            style={{
              width: '100%', 'box-sizing': 'border-box', height: '30px', padding: '0 var(--space-2) 0 28px',
              'font-family': 'inherit', 'font-size': 'var(--font-small)', color: 'var(--text-primary)',
              background: 'var(--surface-1)', border: '1px solid var(--border-subtle)', 'border-radius': 'var(--radius-md)',
            }}
          />
        </div>

        {/* Panel groups */}
        <div style={{ flex: '1', overflow: 'auto', padding: 'var(--space-1) 0 var(--space-2)' }}>
          <Show when={dataStore.panels.filter((p) => (p.kind !== 'tests' && p.kind !== 'services' && p.kind !== 'requests') || devmcpEnabled()).length === 0 && needle() === ''}>
            <div style={{
              padding: 'var(--space-5) var(--space-4)', 'text-align': 'center',
              color: 'var(--text-muted)', 'font-size': 'var(--font-small)', 'line-height': '1.5',
            }}>
              {t('workspace.empty')}
            </div>
          </Show>
          <Show when={noResults()}>
            <div role="status" style={{ padding: 'var(--space-4)', 'text-align': 'center', color: 'var(--text-muted)', 'font-size': 'var(--font-small)' }}>
              {t('workspace.no_results', { query: filter().trim() })}
            </div>
          </Show>

          {/* Open panels */}
          <Show when={grouped().length > 0}>
            <div data-workspace-open>
              <SectionLabel
                section="open"
                label={t('workspace.open')}
                count={openCount()}
                open={!collapsedGroups().has('open')}
                onToggle={() => toggleGroup('open')}
                controls={openRegion}
              />
              <div id={openRegion}>
                <Show when={!collapsedGroups().has('open')}>
                  <For each={grouped()}>
                    {([groupKey, panels]) => {
                      const meta = GROUP_META[groupKey] ?? GROUP_META.other;
                      const regionId = createUniqueId();
                      const collapsed = () => collapsedGroups().has(groupKey);
                      return (
                        <div data-workspace-group={groupKey}>
                          <Show when={showSubgroups()}>
                            <SectionLabel
                              nested
                              section={groupKey}
                              label={t(meta.label)}
                              count={panels.length}
                              open={!collapsed()}
                              onToggle={() => toggleGroup(groupKey)}
                              controls={regionId}
                            />
                          </Show>
                          <div id={regionId}>
                            <Show when={!showSubgroups() || !collapsed()}>
                              <For each={panels}>{(panel) => <PanelRow panel={panel} />}</For>
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </div>
          </Show>

          <StreamingSection
            collapsed={collapsedGroups().has('streaming')}
            onToggle={() => toggleGroup('streaming')}
          />
          <PluginsSection
            collapsed={collapsedGroups().has('plugins')}
            onToggle={() => toggleGroup('plugins')}
          />
          <TestsSection />
          <ServicesSection />
          <RequestsSection />

          {/* Library (#35): bookmarks, notes, todos, clipboard. Local data. */}
          <div data-workspace-library style={{ 'margin-top': 'var(--space-3)', 'padding-top': 'var(--space-2)', 'border-top': '1px solid var(--border-subtle)' }}>
            <SectionLabel
              section="library"
              label={t('workspace.library')}
              open={!collapsedGroups().has('library')}
              onToggle={() => toggleGroup('library')}
              controls={libraryRegion}
            />
            <div id={libraryRegion}>
              <Show when={!collapsedGroups().has('library')}>
                <BookmarksSection defaultCollapsed />
                <NoteSection type="note" label={t('workspace.notes')} icon="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" color="var(--info)" />
                <NoteSection type="todo" label={t('workspace.todos')} icon="M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" color="var(--success)" />
                <NoteSection type="clipboard" label={t('workspace.clipboard')} icon="M9 2H5a2 2 0 00-2 2v16a2 2 0 002 2h14a2 2 0 002-2V8l-6-6zM9 2v4h4" color="var(--accent)" />
              </Show>
            </div>
          </div>
        </div>

        {/* Pinned footer: the same Settings sheet the topbar gear opens. */}
        <div style={{ padding: 'var(--space-2) 0', 'border-top': '1px solid var(--border-subtle)' }}>
          <div data-ws-row style={{ display: 'flex', margin: '0 var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
            <button
              type="button"
              data-ws-nav
              data-workspace-settings
              title={t('workspace.settings_hint')}
              onClick={() => openSettingsTab(OPEN_SETTINGS_EVENT, undefined)}
              style={{
                flex: '1', 'min-width': '0', 'min-height': '32px', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)',
                padding: '0 var(--space-2)', background: 'none', border: 'none', 'border-radius': 'var(--radius-md)', cursor: 'pointer',
                color: 'var(--text-primary)', 'font-family': 'inherit', 'font-size': 'var(--font-ui)', 'font-weight': '500', 'text-align': 'left',
              }}
            >
              <IconTile color="var(--text-secondary)" path={SETTINGS_ICON} />
              <span style={{ flex: '1' }}>{t('workspace.settings')}</span>
              <Show when={devmcpClientConnected()}>
                <span
                  data-workspace-agent-dot
                  role="img"
                  aria-label={t('workspace.agent_connected')}
                  title={t('workspace.agent_connected')}
                  style={{ width: '6px', height: '6px', 'border-radius': '50%', background: 'var(--success)', 'flex-shrink': '0' }}
                />
              </Show>
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
};

const NoteSection: Component<{ type: NoteItem['type']; label: string; icon: string; color: string }> = (props) => {
  const [expanded, setExpanded] = createSignal(false);
  const regionId = createUniqueId();
  const allItems = () => notesStore.items.filter((i) => i.type === props.type);
  const items = () => allItems().filter((i) => matches(i.title, i.content, i.sourceTitle));
  /** A filter that finds something opens the section; one that finds nothing hides it. */
  const filtering = () => needle() !== '';
  const isOpen = () => (filtering() ? items().length > 0 : expanded());

  return (
    <Show when={!filtering() || items().length > 0}>
      <div data-workspace-notes={props.type}>
        <LibraryRow
          label={props.label}
          color={props.color}
          icon={props.icon}
          count={allItems().length}
          open={isOpen()}
          onToggle={() => setExpanded((e) => !e)}
          controls={regionId}
        />
        <div id={regionId}>
          <Show when={isOpen() && items().length > 0}>
            <For each={items()}>
              {(item) => (
                <div
                  data-ws-row
                  style={{
                    display: 'flex', 'align-items': 'center', gap: 'var(--space-1)',
                    margin: '0 var(--space-2)', 'min-height': '32px', 'border-radius': 'var(--radius-md)',
                    'padding-left': '28px',
                  }}
                >
                  {/* Todo checkbox: a 24px target around a 14px box */}
                  <Show when={props.type === 'todo'}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={item.done ? 'true' : 'false'}
                      onClick={() => notesStore.toggleDone(item.id)}
                      title={t(item.done ? 'workspace.todo_reopen' : 'workspace.todo_complete')}
                      aria-label={t(item.done ? 'workspace.todo_reopen' : 'workspace.todo_complete')}
                      style={{ ...rowIconButton, 'flex-shrink': '0' }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '14px', height: '14px', 'border-radius': '4px', display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                          background: item.done ? props.color : 'transparent',
                          border: `1.5px solid ${item.done ? props.color : 'var(--text-muted)'}`,
                          color: 'var(--on-accent)',
                        }}
                      >
                        <Show when={item.done}>
                          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5">
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        </Show>
                      </span>
                    </button>
                  </Show>

                  <button
                    type="button"
                    data-ws-nav
                    onClick={(e: MouseEvent) => {
                      if (props.type === 'clipboard') {
                        navigator.clipboard.writeText(item.content).catch(() => {});
                        showToast(t('selection.copied'), e);
                      } else {
                        // Open note/todo in editable panel
                        dataStore.spawnNotePanel(item.id, item.title ?? item.content.slice(0, 60), item.content);
                      }
                    }}
                    title={props.type === 'clipboard' ? t('workspace.click_to_copy') : t('workspace.open_note')}
                    style={{
                      flex: '1', 'min-width': '0', 'min-height': '32px', padding: '0 0 0 var(--space-2)', background: 'none', border: 'none',
                      'border-radius': 'var(--radius-md)', cursor: 'pointer', 'text-align': 'left', 'font-family': 'inherit',
                    }}
                  >
                    <span data-note-id={item.id} style={{
                      display: 'block', 'font-size': 'var(--font-small)', 'font-weight': '500',
                      color: item.done ? 'var(--text-muted)' : 'var(--text-primary)',
                      'text-decoration': item.done ? 'line-through' : 'none',
                      overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
                      transition: 'color 200ms ease',
                    }}>
                      {item.title ?? item.content.slice(0, 60)}
                    </span>
                    <span style={{ display: 'block', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                      {formatTimeAgo(item.createdAt)}
                      <Show when={item.sourceTitle}> · {item.sourceTitle}</Show>
                    </span>
                  </button>

                  <span data-ws-actions style={{ display: 'inline-flex', 'padding-right': 'var(--space-1)' }}>
                    <button
                      type="button"
                      onClick={() => notesStore.removeItem(item.id)}
                      title={t('workspace.remove_item')}
                      aria-label={t('workspace.remove_item')}
                      style={rowIconButton}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </span>
                </div>
              )}
            </For>
          </Show>

          {/* The how-to hint appears only inside an expanded, empty section. */}
          <Show when={isOpen() && !filtering() && allItems().length === 0}>
            <div style={{ padding: 'var(--space-1) var(--space-4) var(--space-2) 44px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
              {props.type === 'clipboard'
                ? t('workspace.hint.clipboard')
                : props.type === 'todo'
                ? t('workspace.hint.todo')
                : t('workspace.hint.note')}
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
};

/** Toast notification — renders at bottom-center of screen */
const CopyToast: Component = () => (
  <Show when={toastMsg()}>
    <div data-native-occluder style={{
      position: 'fixed',
      left: `${toastPos().x}px`,
      top: `${toastPos().y}px`,
      transform: 'translate(-50%, -100%)',
      padding: '5px 12px',
      background: 'color-mix(in srgb, var(--success) 18%, var(--surface-1))',
      border: '1px solid color-mix(in srgb, var(--success) 45%, transparent)',
      'border-radius': '999px',
      color: 'var(--text-primary)',
      'font-size': 'var(--font-caption)', 'font-weight': '600',
      'box-shadow': '0 4px 16px rgba(0,0,0,0.35)',
      'z-index': '99999',
      animation: 'popover-up 150ms cubic-bezier(0.22, 1, 0.36, 1)',
      'pointer-events': 'none',
    }}>
      {toastMsg()}
    </div>
  </Show>
);

export { CopyToast };
export default WorkspaceSidebar;
