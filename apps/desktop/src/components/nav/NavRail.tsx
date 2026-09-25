import { type Component, For } from 'solid-js';
import { dataStore } from '../../store/data';
import { UADP_SERVICES } from '@astral/uadp-core';
import { t } from '../../i18n';

const SERVICES = UADP_SERVICES;

const NavRail: Component = () => {
  const active = () => dataStore.filter;

  return (
    <nav
      class="w-14 shrink-0 flex flex-col items-center py-3 gap-1 overflow-hidden"
      style={{ background: 'var(--c-surface)', "border-right": '1px solid var(--c-edge)' }}
    >
      {/* Brand logo */}
      <div
        class="w-9 h-9 rounded-lg flex items-center justify-center mb-3"
        style={{ background: 'rgba(255,122,61,0.12)' }}
      >
        <svg viewBox="0 0 64 64" width="20" height="20">
          <defs>
            <linearGradient id="nav-a-grad" x1="0.5" y1="1" x2="0.5" y2="0">
              <stop offset="0" stop-color="#FFB84D"/>
              <stop offset="0.5" stop-color="#FF7A3D"/>
              <stop offset="1" stop-color="#00C9DB"/>
            </linearGradient>
          </defs>
          <path d="M 32 6 L 58 58 L 46 58 L 32 23 L 18 58 L 6 58 Z" fill="url(#nav-a-grad)"/>
          <ellipse cx="32" cy="45" rx="4" ry="4" fill="#FFB84D"/>
        </svg>
      </div>

      {/* Services */}
      <div class="flex-1 flex flex-col items-center gap-1 overflow-y-auto scrollbar-none">
        <For each={SERVICES}>
          {(svc) => (
            <button
              class="w-9 h-9 rounded-lg flex items-center justify-center text-[10px] font-semibold uppercase tracking-wider transition-all duration-150"
              style={
                active() === svc.id
                  ? { background: svc.color, color: '#fff', "box-shadow": `0 0 12px ${svc.color}40` }
                  : { color: 'var(--c-dim)' }
              }
              title={t(active() === svc.id ? 'nav.service_unfilter' : 'nav.service_filter', { service: svc.label })}
              aria-label={t(active() === svc.id ? 'nav.service_unfilter' : 'nav.service_filter', { service: svc.label })}
              onClick={() => dataStore.setFilter(active() === svc.id ? null : svc.id)}
              onMouseEnter={(e) => {
                if (active() !== svc.id) {
                  e.currentTarget.style.background = 'var(--c-hover)';
                  e.currentTarget.style.color = 'var(--c-muted)';
                }
              }}
              onMouseLeave={(e) => {
                if (active() !== svc.id) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--c-dim)';
                }
              }}
            >
              {svc.id.slice(0, 2).toUpperCase()}
            </button>
          )}
        </For>
      </div>

      {/* Status */}
      <div class="pt-2 flex flex-col items-center" style={{ "border-top": '1px solid var(--c-edge)' }}>
        <div class="w-9 h-9 flex flex-col items-center justify-center" title={t('nav.services_connected', { count: String(SERVICES.length) })}>
          <span class="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--c-ok)' }} />
          <span class="mono text-[8px] mt-0.5" style={{ color: 'var(--c-dim)' }}>14</span>
        </div>
      </div>
    </nav>
  );
};

export default NavRail;
