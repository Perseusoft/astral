import { type Component, type JSX, Show, For, createSignal, createMemo } from 'solid-js';
import { dataStore, type FloatingPanel } from '../../store/data';
import { notesStore, type NoteItem } from '../../store/notes';
import { SERVICE_COLORS } from '@astral/uadp-core';
import { t } from '../../i18n';
import { formatDate } from '../../lib/format-locale';
import { streamingMediaControl, type StreamingNowPlaying } from '../../lib/commands';
import { streamingNowPlaying } from '../../store/streaming-media';
import { BrandMark } from '../shell/BrandMark';
import { pluginPlayback, pluginsStore } from '../../store/plugins';
import { profileOf, statusLabelKey } from '../../lib/plugin-types';
import { devmcpEnabled } from '../../store/devmcp';
import { openTestsPanel, savedTests } from '../../store/saved-tests';
import { lastRunGlyph } from '../../lib/saved-tests';
import { BookmarksSection } from '../bookmarks/BookmarksSection';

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
  if (e) setToastPos({ x: e.clientX, y: e.clientY - 30 });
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

const SectionHeader: Component<{
  label: string;
  icon: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  section?: string;
}> = (props) => (
  <button
    onClick={() => props.onToggle()}
    data-workspace-section={props.section}
    title={t(props.collapsed ? 'workspace.group_expand' : 'workspace.group_collapse', { group: props.label })}
    style={{
      width: '100%', display: 'flex', "align-items": 'center', gap: '8px',
      padding: '6px 14px', background: 'none', border: 'none',
      cursor: 'pointer', color: 'var(--text-secondary)',
      "font-size": '10px', "font-weight": '600',
      "text-transform": 'uppercase', "letter-spacing": '0.06em',
    }}
  >
    <svg
      width="8" height="8" viewBox="0 0 24 24" fill="currentColor"
      style={{ transition: 'transform 150ms', transform: props.collapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d={props.icon} />
    </svg>
    {props.label}
    <span style={{ "margin-left": 'auto', "font-size": '9px', color: 'var(--text-ghost)', "font-weight": '400' }}>
      {props.count}
    </span>
  </button>
);

/** One open panel: focus on click, hide/restore and close on the right. */
const PanelRow: Component<{
  panel: FloatingPanel;
  /** Drawn where the service-colour dot goes. Defaults to the dot. */
  leading?: JSX.Element;
  /** Drawn under the title, like a note's date line. */
  secondary?: JSX.Element;
  /** Drawn before the hide/close buttons. */
  trailing?: JSX.Element;
}> = (props) => {
  const panel = props.panel;
  const color = SERVICE_COLORS[panel.serviceId] || '#FF7A3D';
  return (
    <div
      data-workspace-panel={panel.id}
      title={t('workspace.focus_panel')}
      style={{
        display: 'flex', "align-items": 'center', gap: '8px',
        padding: '5px 14px 5px 34px',
        cursor: 'pointer',
        transition: 'background 100ms',
        opacity: (panel.hidden || panel.minimized) ? '0.45' : '1',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-1)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
      onClick={() => {
        if (panel.hidden) {
          dataStore.showPanel(panel.id);
        } else if (panel.minimized) {
          dataStore.toggleMinimize(panel.id);
        }
        dataStore.bringToFront(panel.id);
        // Animate pop-in from sidebar
        popIn(panel.id);
      }}
    >
      {props.leading ?? (
        <div style={{
          width: '6px', height: '6px', "border-radius": '50%',
          background: color, "flex-shrink": '0',
        }} />
      )}
      <div style={{ flex: '1', "min-width": '0' }}>
        <div style={{
          "font-size": '11px', color: 'var(--text-primary)',
          overflow: 'hidden', "text-overflow": 'ellipsis',
          "white-space": 'nowrap',
        }}>
          {panel.title}
        </div>
        {props.secondary}
      </div>
      {props.trailing}
      {/* Minimize / restore toggle */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (panel.hidden) {
            dataStore.showPanel(panel.id);
            popIn(panel.id);
          } else {
            dataStore.hidePanel(panel.id);
          }
        }}
        title={panel.hidden ? t('workspace.restore') : t('workspace.hide')}
        aria-label={panel.hidden ? t('workspace.restore') : t('workspace.hide')}
        style={{
          width: '18px', height: '18px', "border-radius": '4px',
          background: 'none', border: 'none', cursor: 'pointer',
          color: panel.hidden ? 'var(--accent-text)' : 'var(--text-ghost)',
          display: 'flex',
          "align-items": 'center', "justify-content": 'center',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          {panel.hidden
            ? <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
            : <path d="M5 12h14" />
          }
        </svg>
      </button>
      {/* Close permanently */}
      <button
        onClick={(e) => { e.stopPropagation(); dataStore.closePanel(panel.id); }}
        title={t('workspace.close')}
        aria-label={t('workspace.close')}
        style={{
          width: '18px', height: '18px', "border-radius": '4px',
          background: 'none', border: 'none', cursor: 'pointer',
          color: 'var(--text-ghost)', display: 'flex',
          "align-items": 'center', "justify-content": 'center',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

/** A TV screen, for the STREAMING header. */
const STREAMING_ICON = 'M2 7a2 2 0 012-2h16a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2zM8 22h8M12 19v3';

/** A row of a streaming panel: the service's brand tile, and what it is playing. */
const StreamingRow: Component<{ panel: FloatingPanel }> = (props) => {
  const np = () => panelNowPlaying(props.panel);
  const serviceId = props.panel.streamingServiceId ?? '';
  return (
    <PanelRow
      panel={props.panel}
      leading={<BrandMark seed={serviceId} size={14} />}
      secondary={
        <Show when={np()}>
          {(item) => (
            <div
              data-workspace-now-playing={serviceId}
              style={{
                "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '1px',
                overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
              }}
            >
              {item().artist ? `${item().title} · ${item().artist}` : item().title}
            </div>
          )}
        </Show>
      }
      trailing={
        <Show when={np()}>
          {(item) => {
            const label = () => t(item().playing ? 'workspace.streaming_pause' : 'workspace.streaming_play', { service: item().serviceName });
            return (
              <button
                data-workspace-playing={item().playing ? 'true' : 'false'}
                onClick={(e) => {
                  e.stopPropagation();
                  streamingMediaControl(item().serviceId, 'toggle').catch((error) => {
                    console.warn(`[media] toggle on ${item().serviceId} failed:`, error);
                  });
                }}
                title={label()}
                aria-label={label()}
                style={{
                  width: '18px', height: '18px', "border-radius": '4px',
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: item().playing ? 'var(--accent-text)' : 'var(--text-ghost)',
                  display: 'flex', "align-items": 'center', "justify-content": 'center',
                  "flex-shrink": '0',
                }}
              >
                <Show
                  when={item().playing}
                  fallback={
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  }
                >
                  {/* Equalizer bars: playing. */}
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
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
 * mounted — unlike NOTES/TODOS/CLIPBOARD, there is nothing to teach with a
 * placeholder, and an empty section is noise above the panels that do exist.
 */
const StreamingSection: Component<{ collapsed: boolean; onToggle: () => void }> = (props) => {
  const panels = createMemo(() => dataStore.panels.filter(isStreamingPanel));
  return (
    <Show when={panels().length > 0}>
      <div data-workspace-group="streaming" style={{ "margin-bottom": '2px' }}>
        <SectionHeader
          section="streaming"
          label={t('workspace.streaming')}
          icon={STREAMING_ICON}
          count={panels().length}
          collapsed={props.collapsed}
          onToggle={props.onToggle}
        />
        <Show when={!props.collapsed}>
          <For each={panels()}>{(panel) => <StreamingRow panel={panel} />}</For>
        </Show>
      </div>
    </Show>
  );
};

/** A plug, for the PLUGINS header. */
const PLUGINS_ICON = 'M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4';

const STATUS_DOT: Record<string, string> = {
  connected: '#22c55e',
  discovered: '#60a5fa',
  pairing: '#60a5fa',
  unauthorized: '#FF8A8A',
  unreachable: '#FF8A8A',
  absent: 'var(--text-ghost)',
};

/**
 * PLUGINS: local apps Astral knows (docs/Astral_Plugins.md §7). One row per
 * plugin, not per panel: a click opens (or brings forward) its panel, which
 * says "not open · Open" itself when the app is closed — the normal case half
 * the time, so the row stays calm. Absent when Rust knows no plugin at all.
 */
const PluginsSection: Component<{ collapsed: boolean; onToggle: () => void }> = (props) => {
  const plugins = () => pluginsStore.list();
  return (
    <Show when={plugins().length > 0}>
      <div data-workspace-group="plugins" style={{ "margin-bottom": '2px' }}>
        <SectionHeader
          section="plugins"
          label={t('workspace.plugins')}
          icon={PLUGINS_ICON}
          count={plugins().length}
          collapsed={props.collapsed}
          onToggle={props.onToggle}
        />
        <Show when={!props.collapsed}>
          <For each={plugins()}>
            {(p) => {
              const np = () => pluginPlayback(p.id);
              return (
                <button
                  data-workspace-plugin={p.id}
                  onClick={() => dataStore.openPluginPanel(p.id, p.name)}
                  title={t(statusLabelKey(p.status))}
                  style={{
                    width: '100%', display: 'flex', "align-items": 'center', gap: '8px',
                    padding: '5px 14px 5px 28px', background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--text-secondary)', "text-align": 'left', "font-family": 'inherit',
                  }}
                >
                  <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: STATUS_DOT[p.status] ?? 'var(--text-ghost)', "flex-shrink": '0' }} />
                  <span style={{ flex: '1', "min-width": '0' }}>
                    <span style={{ display: 'block', "font-size": '11px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                      {p.name}
                    </span>
                    <Show when={np()?.item}>
                      {(item) => (
                        <span style={{ display: 'block', "font-size": '9px', color: 'var(--text-ghost)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                          {item().artist ? `${item().title} · ${item().artist}` : item().title}
                        </span>
                      )}
                    </Show>
                  </span>
                  <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{t(profileOf(p.type).labelKey)}</span>
                </button>
              );
            }}
          </For>
        </Show>
      </div>
    </Show>
  );
};

/** A flask, for the TESTS row. */
const TESTS_ICON = 'M9 3h6M10 3v6L4.5 18.5A2 2 0 006.2 21.5h11.6a2 2 0 001.7-3L14 9V3M7.5 15h9';

/**
 * TESTS: one row that opens (or brings forward) the saved-tests panel
 * (issue #32). Shown in Developer mode, while the panel exists, or once the
 * list has tests — never as noise for someone who has none.
 */
const TestsSection: Component = () => {
  const panel = () => dataStore.panels.find((p) => p.kind === 'tests') ?? null;
  const visible = () => devmcpEnabled() || panel() !== null || savedTests.list().length > 0;
  const failing = () => savedTests.list().filter((x) => x.lastRun?.status === 'failed').length;
  return (
    <Show when={visible()}>
      <div data-workspace-group="tests" style={{ "margin-bottom": '2px' }}>
        <button
          type="button"
          data-workspace-tests
          onClick={() => openTestsPanel()}
          title={t('tests.open_panel')}
          style={{
            width: '100%', display: 'flex', "align-items": 'center', gap: '8px',
            padding: '6px 14px', background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-secondary)', "font-size": '10px', "font-weight": '600',
            "text-transform": 'uppercase', "letter-spacing": '0.06em', "font-family": 'inherit',
            opacity: panel()?.hidden || panel()?.minimized ? '0.7' : '1',
          }}
        >
          <span style={{ width: '8px' }} />
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d={TESTS_ICON} />
          </svg>
          {t('tests.title')}
          <span style={{ "margin-left": 'auto', "font-size": '9px', color: 'var(--text-ghost)', "font-weight": '400', "text-transform": 'none' }}>
            <Show when={failing() > 0} fallback={savedTests.list().length || ''}>
              <span title={t('tests.failing', { n: String(failing()) })}>{lastRunGlyph('failed')} {failing()}</span>
            </Show>
          </span>
        </button>
      </div>
    </Show>
  );
};

const WorkspaceSidebar: Component<Props> = (props) => {
  const [collapsedGroups, setCollapsedGroups] = createSignal<Set<string>>(new Set());

  const grouped = createMemo(() => {
    const groups: Record<string, FloatingPanel[]> = {};
    for (const panel of dataStore.panels) {
      if (isStreamingPanel(panel)) continue;
      // A plugin's panel is reached from the PLUGINS section's row for it.
      if (panel.kind === 'plugin') continue;
      // So is the Tests panel, from the TESTS row.
      if (panel.kind === 'tests') continue;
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

  /** STREAMING sits right after OTHER, or after the last group when there is no OTHER. */
  const hasOther = createMemo(() => grouped().some(([g]) => g === 'other'));

  const toggleGroup = (g: string) => {
    const s = new Set(collapsedGroups());
    s.has(g) ? s.delete(g) : s.add(g);
    setCollapsedGroups(s);
  };

  const streamingSection = () => (
    <StreamingSection
      collapsed={collapsedGroups().has('streaming')}
      onToggle={() => toggleGroup('streaming')}
    />
  );

  return (
    <Show when={props.open}>
      <div
        class="animate-slide-right"
        style={{
          width: '260px',
          "flex-shrink": '0',
          display: 'flex',
          "flex-direction": 'column',
          background: 'var(--bg)',
          "border-right": '1px solid var(--border-subtle)',
          overflow: 'hidden',
          // Match ChatPanel — stack above any FloatingPanel HTML
          "z-index": '1000',
          position: 'relative',
        }}
      >
        {/* Header */}
        <div style={{
          padding: '12px 14px',
          display: 'flex', "align-items": 'center',
          "border-bottom": '1px solid var(--border-subtle)',
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" stroke-width="1.5" style={{ "margin-right": '8px' }}>
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
          </svg>
          <span style={{ "font-size": '12px', "font-weight": '700', color: 'var(--text-primary)', flex: '1', "letter-spacing": '0.03em' }}>
            {t('topbar.workspace')}
          </span>
          <span style={{ "font-size": '10px', color: 'var(--text-ghost)', "margin-right": '8px' }}>
            {dataStore.panels.length}
          </span>
          <button
            onClick={props.onClose}
            title={t('workspace.close_sidebar')}
            aria-label={t('workspace.close_sidebar')}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              color: 'var(--text-muted)', display: 'flex',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Panel groups */}
        <div style={{ flex: '1', overflow: 'auto', padding: '6px 0' }}>
          <Show when={dataStore.panels.length === 0}>
            <div style={{
              padding: '24px 16px', "text-align": 'center',
              color: 'var(--text-ghost)', "font-size": '11px',
            }}>
              {t('workspace.empty')}
            </div>
          </Show>

          <For each={grouped()}>
            {([groupKey, panels]) => {
              const meta = GROUP_META[groupKey] ?? GROUP_META.other;
              const collapsed = () => collapsedGroups().has(groupKey);
              return (
                <>
                  <div data-workspace-group={groupKey} style={{ "margin-bottom": '2px' }}>
                    <SectionHeader
                      section={groupKey}
                      label={t(meta.label)}
                      icon={meta.icon}
                      count={panels.length}
                      collapsed={collapsed()}
                      onToggle={() => toggleGroup(groupKey)}
                    />
                    <Show when={!collapsed()}>
                      <For each={panels}>{(panel) => <PanelRow panel={panel} />}</For>
                    </Show>
                  </div>
                  <Show when={groupKey === 'other'}>{streamingSection()}</Show>
                </>
              );
            }}
          </For>
          <Show when={!hasOther()}>{streamingSection()}</Show>
          <PluginsSection
            collapsed={collapsedGroups().has('plugins')}
            onToggle={() => toggleGroup('plugins')}
          />
          <TestsSection />

          {/* Bookmarks (#35) / Notes / Todos / Clipboard — local data */}
          <div style={{
            "margin-top": '8px', "padding-top": '8px',
            "border-top": '1px solid var(--border-subtle)',
          }}>
            <BookmarksSection />
            <NoteSection type="note" label={t('workspace.notes')} icon="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" color="#a78bfa" />
            <NoteSection type="todo" label={t('workspace.todos')} icon="M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" color="#22c55e" />
            <NoteSection type="clipboard" label={t('workspace.clipboard')} icon="M9 2H5a2 2 0 00-2 2v16a2 2 0 002 2h14a2 2 0 002-2V8l-6-6zM9 2v4h4" color="#60a5fa" />
          </div>
        </div>
      </div>
    </Show>
  );
};

const NoteSection: Component<{ type: NoteItem['type']; label: string; icon: string; color: string }> = (props) => {
  const [expanded, setExpanded] = createSignal(true);
  const items = () => notesStore.items.filter(i => i.type === props.type);

  return (
    <div style={{ "margin-bottom": '2px' }}>
      <button
        onClick={() => setExpanded(e => !e)}
        title={t(expanded() ? 'workspace.group_collapse' : 'workspace.group_expand', { group: props.label })}
        style={{
          width: '100%', display: 'flex', "align-items": 'center', gap: '8px',
          padding: '6px 14px', background: 'none', border: 'none',
          cursor: 'pointer', color: 'var(--text-secondary)',
          "font-size": '10px', "font-weight": '600',
          "text-transform": 'uppercase', "letter-spacing": '0.06em',
        }}
      >
        <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor"
          style={{ transition: 'transform 150ms', transform: expanded() ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
          <path d="M6 9l6 6 6-6" />
        </svg>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="1.5">
          <path d={props.icon} />
        </svg>
        <span style={{ color: items().length > 0 ? 'var(--text-primary)' : 'var(--text-ghost)' }}>
          {props.label}
        </span>
        <Show when={items().length > 0}>
          <span style={{ "margin-left": 'auto', "font-size": '9px', color: 'var(--text-ghost)', "font-weight": '400' }}>
            {items().length}
          </span>
        </Show>
      </button>

      <Show when={expanded() && items().length > 0}>
        <For each={items()}>
          {(item) => (
            <div
              style={{
                display: 'flex', "align-items": 'flex-start', gap: '6px',
                padding: '4px 14px 4px 34px',
                transition: 'background 100ms',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-1)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              {/* Todo checkbox */}
              <Show when={props.type === 'todo'}>
                <button
                  onClick={() => notesStore.toggleDone(item.id)}
                  title={t(item.done ? 'workspace.todo_reopen' : 'workspace.todo_complete')}
                  aria-label={t(item.done ? 'workspace.todo_reopen' : 'workspace.todo_complete')}
                  style={{
                    width: '14px', height: '14px', "border-radius": '3px', "flex-shrink": '0',
                    "margin-top": '1px',
                    background: item.done ? props.color : 'transparent',
                    border: `1.5px solid ${item.done ? props.color : 'var(--border-default)'}`,
                    cursor: 'pointer', display: 'flex', "align-items": 'center', "justify-content": 'center',
                    color: '#fff',
                  }}
                >
                  <Show when={item.done}>
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                      <path d="M20 6L9 17l-5-5" />
                    </svg>
                  </Show>
                </button>
              </Show>

              {/* Clipboard dot */}
              <Show when={props.type === 'clipboard'}>
                <div style={{ width: '5px', height: '5px', "border-radius": '50%', background: props.color, "flex-shrink": '0', "margin-top": '5px' }} />
              </Show>

              {/* Note dot */}
              <Show when={props.type === 'note'}>
                <div style={{ width: '5px', height: '5px', "border-radius": '50%', background: props.color, "flex-shrink": '0', "margin-top": '5px' }} />
              </Show>

              <div
                style={{ flex: '1', "min-width": '0', cursor: 'pointer' }}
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
              >
                <div data-note-id={item.id} style={{
                  "font-size": '11px',
                  color: item.done ? 'var(--text-ghost)' : 'var(--text-primary)',
                  "text-decoration": item.done ? 'line-through' : 'none',
                  overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                  transition: 'color 200ms ease',
                }}>
                  {item.title ?? item.content.slice(0, 60)}
                </div>
                <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '1px' }}>
                  <span style={{ "font-size": '8px', color: 'var(--text-ghost)' }}>
                    {formatTimeAgo(item.createdAt)}
                  </span>
                  <Show when={item.sourceTitle}>
                    <span style={{ "font-size": '8px', color: 'var(--text-ghost)' }}>
                      · {item.sourceTitle}
                    </span>
                  </Show>
                </div>
              </div>

              <button
                onClick={() => notesStore.removeItem(item.id)}
                title={t('workspace.remove_item')}
                aria-label={t('workspace.remove_item')}
                style={{
                  width: '16px', height: '16px', "border-radius": '4px',
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: 'var(--text-ghost)', display: 'flex',
                  "align-items": 'center', "justify-content": 'center',
                  "flex-shrink": '0', opacity: '0.5',
                }}
              >
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}
        </For>
      </Show>

      <Show when={expanded() && items().length === 0}>
        <div style={{ padding: '4px 14px 4px 34px', "font-size": '10px', color: 'var(--text-ghost)' }}>
          {props.type === 'clipboard'
            ? t('workspace.hint.clipboard')
            : props.type === 'todo'
            ? t('workspace.hint.todo')
            : t('workspace.hint.note')}
        </div>
      </Show>
    </div>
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
      background: 'rgba(34, 197, 94, 0.18)',
      border: '1px solid rgba(34, 197, 94, 0.45)',
      "border-radius": '999px',
      color: '#22c55e',
      "font-size": '11px', "font-weight": '600',
      "box-shadow": '0 4px 16px rgba(0,0,0,0.35)',
      "z-index": '99999',
      animation: 'popover-up 150ms cubic-bezier(0.22, 1, 0.36, 1)',
      "pointer-events": 'none',
    }}>
      {toastMsg()}
    </div>
  </Show>
);

export { CopyToast };
export default WorkspaceSidebar;
