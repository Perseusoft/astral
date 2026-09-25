import { type Component, Show, For, createMemo } from 'solid-js';
import { t } from '../../i18n';
import { dataStore } from '../../store/data';
import DataCard from './DataCard';

const SERVICES = [
  { id: 'nova', color: '#3b82f6' }, { id: 'orbit', color: '#34d399' },
  { id: 'market', color: '#f59e0b' }, { id: 'stream', color: '#ef4444' },
  { id: 'lyra', color: '#ec4899' }, { id: 'echo', color: '#818cf8' },
  { id: 'herald', color: '#2dd4bf' }, { id: 'zinc', color: '#a78bfa' },
  { id: 'pulse', color: '#fb923c' }, { id: 'beacon', color: '#22d3ee' },
  { id: 'compass', color: '#a3e635' }, { id: 'atlas', color: '#38bdf8' },
  { id: 'flame', color: '#f97316' }, { id: 'vortex', color: '#c084fc' },
];

const DataPlayground: Component = () => {
  const hasItems = createMemo(() => dataStore.items.length > 0);
  const count = createMemo(() => dataStore.filteredItems.length);

  return (
    <div class="h-full flex flex-col">
      <Show when={hasItems()} fallback={<CosmosEmptyState />}>
        <div class="flex items-center justify-between px-5 py-3" style={{ "border-bottom": '1px solid var(--c-edge)' }}>
          <div class="flex items-center gap-3">
            <h2 class="text-[13px] font-semibold uppercase tracking-widest" style={{ color: 'var(--c-muted)' }}>
              {dataStore.filter || t('playground.all_services')}
            </h2>
            <span class="mono text-[11px]" style={{ color: 'var(--c-dim)' }}>{count()} items</span>
          </div>
          <button
            class="mono text-[11px] transition-colors cursor-pointer"
            style={{ color: 'var(--c-dim)' }}
            onMouseEnter={(e) => e.currentTarget.style.color = 'var(--c-err)'}
            onMouseLeave={(e) => e.currentTarget.style.color = 'var(--c-dim)'}
            onClick={() => dataStore.clear()}
            title={t('playground.clear_tip')}
          >
            clear
          </button>
        </div>

        <div class="flex-1 overflow-auto p-5">
          <div class="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3">
            <For each={dataStore.filteredItems}>
              {(item, index) => (
                <div class="animate-in" style={{ "animation-delay": `${index() * 50}ms` }}>
                  <DataCard item={item} />
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
};

const CosmosEmptyState: Component = () => {
  return (
    <div class="h-full flex flex-col items-center justify-center px-8">
      <div class="grid grid-cols-7 gap-3 mb-8">
        <For each={SERVICES}>
          {(svc, i) => (
            <div
              class="w-14 h-14 rounded-xl flex flex-col items-center justify-center gap-1 opacity-0 animate-fade-in cursor-default transition-all duration-150"
              style={{
                background: 'var(--c-surface)',
                border: '1px solid var(--c-edge)',
                "animation-delay": `${i() * 60}ms`,
              }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--c-edge-hover)'; e.currentTarget.style.background = 'var(--c-hover)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--c-edge)'; e.currentTarget.style.background = 'var(--c-surface)'; }}
            >
              <div class="w-2 h-2 rounded-full" style={{ background: svc.color }} />
              <span class="mono text-[9px] uppercase tracking-wider" style={{ color: 'var(--c-dim)' }}>
                {svc.id}
              </span>
            </div>
          )}
        </For>
      </div>
      <p class="text-[14px] font-medium mb-1" style={{ color: 'var(--c-muted)' }}>14 services ready</p>
      <p class="mono text-[12px]" style={{ color: 'var(--c-dim)' }}>type a command to start — Ctrl+K</p>
    </div>
  );
};

export default DataPlayground;
