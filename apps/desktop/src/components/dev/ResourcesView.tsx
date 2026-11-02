/**
 * Resources — Astral's task manager.
 *
 * A fixed popover with `role="dialog"`, so `store/native-occlusion.ts` hides
 * only the webviews it actually covers while it is open. While open it holds a
 * lease on the shared watch at `VIEW_INTERVAL_MS` (`store/resources.ts`).
 *
 * What it shows, and what it refuses to show:
 *
 *  • **Totals** — Rust's, computed over de-duplicated processes. Never a sum
 *    of tabs: tabs can share a WebContent process.
 *  • **Processes** — each once, with memory and CPU, and the panels it
 *    serves. Sortable by memory or CPU; heavy ones are highlighted.
 *  • **Components** — the main web view's one figure (WebKit has no
 *    per-element memory API, so every in-app panel is in it together), plus a
 *    DOM-node count per open panel, sampled every few seconds while the view
 *    is open, labelled for what it is: a proxy.
 */

import { type Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import type { ProcessUsage, ResourcesSnapshot } from '../../lib/commands';
import {
  HEAVY_DOM_NODES,
  HEAVY_PROCESS_BYTES,
  formatBytes,
  formatCpu,
  sortProcesses,
  tabsOfProcess,
  type ResourceSort,
} from '../../lib/resources-format';
import { dataStore } from '../../store/data';
import {
  VIEW_INTERVAL_MS,
  closeResourcesView,
  mainUsage,
  resourcesError,
  resourcesFocusTab,
  resourcesSnapshotSignal,
  resourcesViewOpen,
  useResources,
} from '../../store/resources';
import { tabLabelName } from './PanelResourceChrome';

/** How often the Components section recounts DOM nodes while open. */
export const DOM_SAMPLE_MS = 5_000;

/** Count each visible panel's DOM nodes. Cheap enough at 5 s; never run while closed. */
export function countPanelNodes(): Map<string, number> {
  const out = new Map<string, number>();
  if (typeof document === 'undefined') return out;
  const visible = new Set(dataStore.panels.filter((p) => !p.hidden).map((p) => p.id));
  for (const el of document.querySelectorAll<HTMLElement>('[data-panel-id]')) {
    const id = el.getAttribute('data-panel-id');
    if (id && visible.has(id) && !out.has(id)) out.set(id, el.querySelectorAll('*').length);
  }
  return out;
}

const KIND_KEY: Record<string, string> = {
  ui: 'resources.kind.ui',
  webcontent: 'resources.kind.webcontent',
  networking: 'resources.kind.networking',
  gpu: 'resources.kind.gpu',
  other: 'resources.kind.other',
};

const ResourcesBody: Component = () => {
  useResources(VIEW_INTERVAL_MS);
  const [sort, setSort] = createSignal<ResourceSort>('memory');
  const [nodes, setNodes] = createSignal<Map<string, number>>(new Map());

  onMount(() => {
    setNodes(countPanelNodes());
    const timer = setInterval(() => setNodes(countPanelNodes()), DOM_SAMPLE_MS);
    onCleanup(() => clearInterval(timer));
  });

  const snap = (): ResourcesSnapshot | null => resourcesSnapshotSignal();
  const processes = createMemo(() => {
    const s = snap();
    return s ? sortProcesses(s.processes, sort()) : [];
  });
  const components = createMemo(() =>
    dataStore.panels
      .filter((p) => !p.hidden && nodes().has(p.id))
      .map((p) => ({ id: p.id, title: p.title, count: nodes().get(p.id)! }))
      .sort((a, b) => b.count - a.count),
  );
  const focusLabel = () => {
    const tab = resourcesFocusTab();
    return tab ? snap()?.tabs.find((x) => x.tabId === tab)?.label ?? null : null;
  };

  const Row: Component<{ process: ProcessUsage }> = (p) => {
    const heavy = () => p.process.footprintBytes >= HEAVY_PROCESS_BYTES;
    const tabs = () => (snap() ? tabsOfProcess(snap()!, p.process) : []);
    const focused = () => !!focusLabel() && p.process.webviews.includes(focusLabel()!);
    return (
      <div
        data-resources-process={p.process.pid}
        data-kind={p.process.kind}
        data-heavy={heavy() ? 'true' : undefined}
        data-focused={focused() ? 'true' : undefined}
        style={{
          display: 'grid',
          'grid-template-columns': '1fr 72px 56px',
          gap: '8px',
          'align-items': 'baseline',
          padding: '6px 8px',
          'border-radius': '7px',
          background: focused() ? 'var(--accent-bg)' : heavy() ? 'rgba(245,158,11,0.08)' : 'transparent',
          border: `1px solid ${focused() ? 'var(--accent)' : 'transparent'}`,
        }}
      >
        <div style={{ 'min-width': '0' }}>
          <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
            <span style={{ 'font-size': '11.5px', 'font-weight': '600', color: 'var(--text-primary)' }}>
              {t(KIND_KEY[p.process.kind] ?? 'resources.kind.other')}
            </span>
            <span class="mono" style={{ 'font-size': '9.5px', color: 'var(--text-ghost)' }}>pid {p.process.pid}</span>
            <Show when={heavy()}>
              <span style={{ 'font-size': '9px', 'font-weight': '700', color: '#f59e0b', 'text-transform': 'uppercase' }}>{t('resources.heavy')}</span>
            </Show>
            <Show when={p.process.kind === 'webcontent' && p.process.webviews.length > 1}>
              <span data-resources-shared style={{ 'font-size': '9px', color: 'var(--text-muted)' }}>{t('resources.shared_badge')}</span>
            </Show>
          </div>
          <Show when={tabs().length > 0 || p.process.webviews.length > 0}>
            <div style={{ 'font-size': '10.5px', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {p.process.webviews.map(tabLabelName).join(', ')}
            </div>
          </Show>
          <Show when={p.process.kind === 'other' || p.process.kind === 'ui'}>
            <div class="mono" style={{ 'font-size': '9.5px', color: 'var(--text-ghost)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{p.process.name}</div>
          </Show>
        </div>
        <span class="mono" style={{ 'font-size': '11px', 'text-align': 'right', color: heavy() ? '#f59e0b' : 'var(--text-secondary)' }}>
          {formatBytes(p.process.footprintBytes)}
        </span>
        <span class="mono" style={{ 'font-size': '11px', 'text-align': 'right', color: 'var(--text-muted)' }}>{formatCpu(p.process.cpuPercent)}</span>
      </div>
    );
  };

  const SortBtn: Component<{ by: ResourceSort }> = (p) => (
    <button
      type="button"
      data-resources-sort={p.by}
      aria-pressed={sort() === p.by}
      onClick={() => setSort(p.by)}
      style={{
        padding: '2px 8px',
        'border-radius': '6px',
        border: `1px solid ${sort() === p.by ? 'var(--accent)' : 'var(--border-subtle)'}`,
        background: sort() === p.by ? 'var(--accent-bg)' : 'transparent',
        color: sort() === p.by ? 'var(--accent)' : 'var(--text-muted)',
        'font-size': '10.5px',
        'font-family': 'inherit',
        cursor: 'pointer',
      }}
    >
      {t(`resources.sort.${p.by}`)}
    </button>
  );

  const SECTION = { 'font-size': '9.5px', 'font-weight': '700', 'letter-spacing': '0.08em', 'text-transform': 'uppercase', color: 'var(--text-ghost)', padding: '8px 8px 4px' } as const;

  return (
    <Show
      when={snap()}
      fallback={
        <div style={{ padding: '16px 8px', 'font-size': '11.5px', color: resourcesError() ? '#ef4444' : 'var(--text-muted)' }}>
          {resourcesError() ? t('resources.error', { error: resourcesError()! }) : t('resources.waiting')}
        </div>
      }
    >
      {(s) => (
        <Show
          when={s().platformSupported}
          fallback={<div data-resources-unsupported style={{ padding: '16px 8px', 'font-size': '11.5px', color: 'var(--text-muted)' }}>{t('resources.unsupported')}</div>}
        >
          <div data-resources-totals style={{ display: 'flex', gap: '16px', padding: '8px', 'border-radius': '8px', background: 'var(--surface-1)', border: '1px solid var(--border-subtle)' }}>
            <div>
              <div style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{t('resources.memory')}</div>
              <div class="mono" data-resources-total-memory style={{ 'font-size': '16px', 'font-weight': '700', color: 'var(--text-primary)' }}>
                {formatBytes(s().totals.footprintBytes)}
              </div>
            </div>
            <div>
              <div style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{t('resources.cpu')}</div>
              <div class="mono" data-resources-total-cpu style={{ 'font-size': '16px', 'font-weight': '700', color: 'var(--text-primary)' }}>
                {formatCpu(s().totals.cpuPercent)}
              </div>
            </div>
            <div style={{ 'margin-left': 'auto', display: 'flex', gap: '4px', 'align-items': 'center' }}>
              <span style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{t('resources.sort_label')}</span>
              <SortBtn by="memory" />
              <SortBtn by="cpu" />
            </div>
          </div>

          <div style={SECTION}>{t('resources.processes')}</div>
          <div style={{ display: 'grid', 'grid-template-columns': '1fr 72px 56px', gap: '8px', padding: '0 8px 2px', 'font-size': '9.5px', color: 'var(--text-ghost)' }}>
            <span />
            <span style={{ 'text-align': 'right' }}>{t('resources.memory')}</span>
            <span style={{ 'text-align': 'right' }}>{t('resources.cpu')}</span>
          </div>
          <For each={processes()}>{(p) => <Row process={p} />}</For>
          <For each={s().tabs.filter((x) => x.pid == null)}>
            {(tab) => (
              <div data-resources-unmapped style={{ padding: '4px 8px', 'font-size': '10.5px', color: 'var(--text-muted)' }}>
                {tabLabelName(tab.label)} — {t('resources.unmapped')}
              </div>
            )}
          </For>

          <div style={SECTION}>{t('resources.components')}</div>
          <div data-resources-main style={{ display: 'flex', 'justify-content': 'space-between', padding: '4px 8px', 'font-size': '11.5px' }}>
            <span style={{ color: 'var(--text-primary)', 'font-weight': '600' }}>{t('resources.components_main')}</span>
            <span class="mono" style={{ color: 'var(--text-secondary)' }}>{formatBytes(mainUsage()?.footprintBytes)}</span>
          </div>
          <For each={components()}>
            {(c) => (
              <div
                data-resources-component={c.id}
                data-heavy={c.count >= HEAVY_DOM_NODES ? 'true' : undefined}
                style={{ display: 'flex', 'justify-content': 'space-between', gap: '8px', padding: '3px 8px 3px 18px', 'font-size': '11px' }}
              >
                <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{c.title}</span>
                <span class="mono" style={{ color: c.count >= HEAVY_DOM_NODES ? '#f59e0b' : 'var(--text-muted)', 'flex-shrink': '0' }}>
                  {t('resources.dom_nodes', { count: c.count.toLocaleString() })}
                </span>
              </div>
            )}
          </For>
          <div style={{ padding: '6px 8px', 'font-size': '10px', 'line-height': '1.45', color: 'var(--text-ghost)' }}>{t('resources.components_note')}</div>

          <Show when={s().notes.length > 0}>
            <div style={SECTION}>{t('resources.notes')}</div>
            <For each={s().notes}>
              {(n) => <div style={{ padding: '2px 8px', 'font-size': '10px', color: 'var(--text-ghost)' }}>{n}</div>}
            </For>
          </Show>
        </Show>
      )}
    </Show>
  );
};

/** The view, mounted once at the app root; opened by `openResourcesView`. */
export const ResourcesView: Component = () => {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && resourcesViewOpen()) closeResourcesView();
  };
  const onPointer = (e: PointerEvent) => {
    if (!resourcesViewOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-resources-view], [data-resource-chip], [data-resources-open]')) return;
    closeResourcesView();
  };
  onMount(() => {
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    onCleanup(() => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    });
  });
  return (
    <Show when={resourcesViewOpen()}>
      <Portal>
        <div
          role="dialog"
          aria-label={t('resources.title')}
          data-resources-view
          style={{
            position: 'fixed',
            top: '52px',
            right: '16px',
            width: '420px',
            'max-width': 'calc(100vw - 32px)',
            'max-height': 'calc(100vh - 80px)',
            'overflow-y': 'auto',
            padding: '10px',
            background: 'var(--panel-bg)',
            'backdrop-filter': 'var(--panel-blur)',
            border: '1px solid var(--border-default)',
            'border-radius': '12px',
            'box-shadow': '0 12px 40px rgba(0,0,0,0.5)',
            'z-index': '10000',
            'box-sizing': 'border-box',
            animation: 'popover-up 140ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <div style={{ display: 'flex', 'align-items': 'flex-start', gap: '8px', padding: '2px 4px 8px' }}>
            <div style={{ flex: '1' }}>
              <div style={{ 'font-size': '13px', 'font-weight': '700', color: 'var(--text-primary)' }}>{t('resources.title')}</div>
              <div style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('resources.subtitle')}</div>
            </div>
            <button type="button" class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={() => closeResourcesView()} style={{ width: '22px', height: '22px' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <ResourcesBody />
        </div>
      </Portal>
    </Show>
  );
};

export default ResourcesView;
