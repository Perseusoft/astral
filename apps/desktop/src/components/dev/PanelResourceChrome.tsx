import { windowOfTab } from '../../store/tabwin-state';
import { type Component, Show } from 'solid-js';

import { t } from '../../i18n';
import { PrivateIcon } from '../../lib/icons';
import type { TabProfile } from '../../lib/commands';
import { isDefaultProfile, projectDisplayName } from '../../lib/browser-profile';
import { HEAVY_TAB_BYTES, formatBytes, formatCpu, sharedPeers } from '../../lib/resources-format';
import { dataStore } from '../../store/data';
import { browserStore } from '../../store/browser';
import { findPanelOfTab } from '../../lib/browser-tabs';
import { streamingStore } from '../../store/streaming';
import { openResourcesView, resourcesSnapshotSignal, tabUsage, useResources } from '../../store/resources';

/**
 * Two pieces of panel-header chrome for native-webview panels:
 *
 *  • `ProfileBadge` — next to the title, for any non-default profile, so it is
 *    always obvious which cookie jar a panel is on.
 *  • `ResourceChip` — the tab's memory, live, opening the Resources view.
 *
 * Header chrome, never over the body (see `DevMcpPanelChrome.tsx` for why).
 */

/** "Normal", "Ephemeral", "Project: <label>". */
export function profileName(p: TabProfile | null | undefined): string {
  if (!p || p.kind === 'default') return t('profile.default');
  if (p.kind === 'ephemeral') return t('profile.ephemeral');
  return t('profile.project', { name: projectDisplayName(p) });
}

const PROJECT = '#10b981';

export const ProfileBadge: Component<{ profile: TabProfile | null | undefined; compact?: boolean }> = (props) => (
  <Show when={!isDefaultProfile(props.profile) ? props.profile : null}>
    {(p) => {
      const ephemeral = () => p().kind === 'ephemeral';
      const text = () => {
        const v = p();
        return v.kind === 'project' ? projectDisplayName(v) : t('profile.badge.ephemeral');
      };
      const tip = () => {
        const v = p();
        return v.kind === 'project'
          ? t('profile.badge.project_tip', { name: projectDisplayName(v) })
          : t('profile.badge.ephemeral_tip');
      };
      const tone = () => (ephemeral() ? 'var(--private)' : PROJECT);
      const border = () => (ephemeral() ? 'var(--private-border)' : `${PROJECT}66`);
      const fill = () => (ephemeral() ? 'var(--private-bg)' : `${PROJECT}14`);
      return (
        <span
          data-profile-badge={p().kind}
          data-compact={props.compact ? 'true' : undefined}
          title={tip()}
          aria-label={tip()}
          role="img"
          style={{
            display: 'inline-flex',
            'align-items': 'center',
            gap: '3px',
            'max-width': '120px',
            height: '16px',
            padding: '0 6px',
            'border-radius': '999px',
            border: `1px solid ${border()}`,
            background: fill(),
            color: tone(),
            'font-size': '9px',
            'font-weight': '700',
            'letter-spacing': ephemeral() ? '0.05em' : '0',
            'text-transform': ephemeral() ? 'uppercase' : 'none',
            'white-space': 'nowrap',
            overflow: 'hidden',
            'text-overflow': 'ellipsis',
            'flex-shrink': '0',
          }}
        >
          <Show
            when={ephemeral()}
            fallback={
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
            }
          >
            <PrivateIcon size={11} />
          </Show>
          <Show when={!props.compact}>
            <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{text()}</span>
          </Show>
        </span>
      );
    }}
  </Show>
);

/** A webview label (`astral-tab-<id>`) as the panel title the user knows, else the label. */
export function tabLabelName(label: string): string {
  const id = label.startsWith('astral-tab-') ? label.slice('astral-tab-'.length) : label;
  // A browser tab is named after its page (#214: a panel can hold several).
  const tabPanel = findPanelOfTab(dataStore.panels, id);
  if (tabPanel) return browserStore.title(id) ?? tabPanel.title;
  const panel = dataStore.panels.find((p) => p.id === id || (p.kind === 'streaming' && streamingStore.tabId(p.id) === id));
  if (panel) return panel.title;
  // An agent's tab lives in its window and has no canvas panel (#165): name the window.
  const win = windowOfTab(id);
  if (win?.kind === 'agent') return win.title;
  if (label === 'main') return t('resources.label.main');
  return id;
}

/**
 * The tab's memory, live. Takes a lease on the shared watch for as long as it
 * is mounted (`store/resources.ts`).
 *
 * When the tab's WebContent process also serves other web views
 * (`sharedWith`), the figure is that process's, and the chip says "shared"
 * instead of presenting it as this tab's own number.
 */
export function resourceChipTip(tabId: string | null | undefined): string {
  const u = tabUsage(tabId);
  if (!u || u.footprintBytes == null) return t('resources.chip_waiting');
  const mem = formatBytes(u.footprintBytes);
  const peers = sharedPeers(u);
  if (peers.length > 0) return t('resources.chip_shared_tip', { tabs: peers.map(tabLabelName).join(', '), mem });
  return t('resources.chip_tip', { mem, cpu: formatCpu(u.cpuPercent) });
}

/** The chip's text for the overflow menu: "Memory 644 MB". Reactive. */
export function resourceChipLabel(tabId: string | null | undefined): string {
  const u = tabUsage(tabId);
  return t('resources.chip_label', { mem: u?.footprintBytes != null ? formatBytes(u.footprintBytes) : '…' });
}

/** Whether the chip would render for this tab. Reactive. */
export function resourceChipShown(tabId: string | null | undefined): boolean {
  return !!tabId && resourcesSnapshotSignal()?.platformSupported !== false;
}

export const ResourceChip: Component<{ tabId: string | null; compact?: boolean }> = (props) => {
  useResources();
  const usage = () => tabUsage(props.tabId);
  const supported = () => resourcesSnapshotSignal()?.platformSupported !== false;
  const shared = () => {
    const u = usage();
    return !!u && sharedPeers(u).length > 0;
  };
  const heavy = () => (usage()?.footprintBytes ?? 0) >= HEAVY_TAB_BYTES;
  const tip = () => resourceChipTip(props.tabId);
  return (
    <Show when={props.tabId && supported()}>
      <button
        type="button"
        data-resource-chip={props.tabId!}
        data-shared={shared() ? 'true' : undefined}
        data-compact={props.compact ? 'true' : undefined}
        title={tip()}
        aria-label={tip()}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={() => openResourcesView(props.tabId)}
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '4px',
          height: '20px',
          padding: '0 6px',
          'margin-right': '2px',
          'border-radius': '6px',
          border: `1px solid ${heavy() ? 'rgba(245,158,11,0.5)' : 'var(--border-subtle)'}`,
          background: heavy() ? 'rgba(245,158,11,0.10)' : 'transparent',
          color: heavy() ? '#f59e0b' : 'var(--text-muted)',
          'font-size': '10px',
          'font-family': 'inherit',
          cursor: 'pointer',
          'white-space': 'nowrap',
          'flex-shrink': '0',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="6" width="16" height="12" rx="2" />
          <path d="M8 10v4M12 10v4M16 10v4M4 18v2M20 18v2M4 4v2M20 4v2" />
        </svg>
        <Show when={!props.compact}>
          <span class="mono" data-resource-chip-value>
            {usage()?.footprintBytes != null ? formatBytes(usage()!.footprintBytes) : '…'}
          </span>
        </Show>
        <Show when={shared() && !props.compact}>
          <span data-resource-chip-shared style={{ 'font-size': '9px', opacity: '0.8' }}>
            {t('resources.chip_shared')}
          </span>
        </Show>
      </button>
    </Show>
  );
};
