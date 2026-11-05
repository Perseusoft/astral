/**
 * Pieces every part of the DevTools drawer uses: button styles, a keyboard-
 * navigable tab strip, header tables, navigation separators, empty states,
 * and the clipboard.
 */

import { type Component, type JSX, For, Show } from 'solid-js';

import { t } from '../../../i18n';
import type { NavMark } from '../../../lib/commands';
import type { TimingSegment } from '../../../lib/devtools';
import { formatDuration, isSensitiveHeader } from '../../../lib/error-inbox';

export const SMALL_BTN = {
  display: 'inline-flex',
  'align-items': 'center',
  gap: '5px',
  padding: '2px 8px',
  height: '22px',
  'box-sizing': 'border-box',
  'border-radius': '6px',
  border: '1px solid var(--border-default)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': '10.5px',
  'font-weight': '600',
  'font-family': 'inherit',
  'white-space': 'nowrap',
  'flex-shrink': '0',
} as const;

export const ASK_BTN = {
  ...SMALL_BTN,
  border: '1px solid var(--accent)',
  color: 'var(--accent-text)',
  background: 'var(--accent-bg)',
} as const;

export const SECTION_LABEL = {
  'font-size': '9px',
  'font-weight': '700',
  'letter-spacing': '0.08em',
  'text-transform': 'uppercase',
  color: 'var(--text-muted)',
  margin: '0 0 4px',
} as const;

export const MONO_BOX = {
  margin: '0',
  padding: '6px 8px',
  'border-radius': '6px',
  background: 'var(--surface-2)',
  border: '1px solid var(--border-subtle)',
  'font-size': '10.5px',
  'line-height': '1.5',
  color: 'var(--text-secondary)',
  'white-space': 'pre-wrap',
  'word-break': 'break-word',
  'overflow-wrap': 'anywhere',
} as const;

export const MUTED_NOTE = { 'font-size': '10.5px', color: 'var(--text-muted)' } as const;

/** A pill that is on or off (`aria-pressed`). */
export function chipStyle(active: boolean): JSX.CSSProperties {
  return {
    display: 'inline-flex',
    gap: '4px',
    'align-items': 'center',
    height: '20px',
    padding: '0 8px',
    'box-sizing': 'border-box',
    'border-radius': '999px',
    border: `1px solid ${active ? 'var(--accent)' : 'var(--border-default)'}`,
    background: active ? 'var(--accent-bg)' : 'transparent',
    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
    'font-size': '10.5px',
    'font-weight': '600',
    'font-family': 'inherit',
    cursor: 'pointer',
    'white-space': 'nowrap',
    'flex-shrink': '0',
  };
}

export const TEXT_INPUT = {
  height: '22px',
  'box-sizing': 'border-box',
  padding: '0 8px',
  'min-width': '120px',
  'font-size': '11px',
  color: 'var(--text-primary)',
  background: 'var(--surface-2)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '6px',
  outline: 'none',
  'font-family': 'inherit',
} as const;

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/* ── Tabs ─────────────────────────────────────────────────────────────────── */

export interface TabDef<K extends string> {
  key: K;
  label: string;
  badge?: number;
  badgeLabel?: string;
}

/**
 * `role="tablist"` with roving focus: ←/→ move and select, Home/End jump.
 * Panels are `${idBase}-panel-${key}`; tabs are `${idBase}-tab-${key}`.
 */
export function TabStrip<K extends string>(props: {
  idBase: string;
  label: string;
  tabs: readonly TabDef<K>[];
  active: K;
  onSelect: (key: K) => void;
  dense?: boolean;
}): JSX.Element {
  let listRef: HTMLDivElement | undefined;
  function onKeyDown(e: KeyboardEvent) {
    const keys = props.tabs.map((x) => x.key);
    const i = keys.indexOf(props.active);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % keys.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + keys.length) % keys.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = keys.length - 1;
    if (next < 0) return;
    e.preventDefault();
    props.onSelect(keys[next]);
    const key = keys[next];
    queueMicrotask(() => listRef?.querySelector<HTMLElement>(`[data-devtools-tab="${key}"]`)?.focus());
  }
  return (
    <div ref={listRef} role="tablist" aria-label={props.label} onKeyDown={onKeyDown} style={{ display: 'flex', gap: '2px', 'align-items': 'stretch' }}>
      <For each={props.tabs}>
        {(tab) => {
          const selected = () => props.active === tab.key;
          return (
            <button
              type="button"
              role="tab"
              id={`${props.idBase}-tab-${tab.key}`}
              aria-selected={selected() ? 'true' : 'false'}
              aria-controls={`${props.idBase}-panel-${tab.key}`}
              tabindex={selected() ? 0 : -1}
              data-devtools-tab={tab.key}
              onClick={() => props.onSelect(tab.key)}
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                gap: '5px',
                padding: props.dense ? '3px 8px' : '5px 10px',
                border: 'none',
                'border-bottom': `2px solid ${selected() ? 'var(--accent)' : 'transparent'}`,
                background: 'transparent',
                color: selected() ? 'var(--text-primary)' : 'var(--text-secondary)',
                'font-size': props.dense ? '10.5px' : '11.5px',
                'font-weight': selected() ? '700' : '600',
                'font-family': 'inherit',
                cursor: 'pointer',
                'white-space': 'nowrap',
              }}
            >
              {tab.label}
              <Show when={(tab.badge ?? 0) > 0}>
                <span
                  data-devtools-tab-badge={tab.key}
                  aria-label={tab.badgeLabel}
                  class="mono"
                  style={{
                    'min-width': '14px',
                    padding: '0 4px',
                    'border-radius': '999px',
                    background: 'var(--red)',
                    color: '#fff',
                    'font-size': '9.5px',
                    'font-weight': '700',
                    'line-height': '14px',
                    'text-align': 'center',
                  }}
                >
                  {(tab.badge ?? 0) > 99 ? '99+' : tab.badge}
                </span>
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}

/* ── Headers ─────────────────────────────────────────────────────────────── */

export const HeaderTable: Component<{ title: string; headers: [string, string][]; which: string }> = (p) => (
  <div>
    <div style={SECTION_LABEL}>{p.title}</div>
    <Show when={p.headers.length > 0} fallback={<div style={MUTED_NOTE}>{t('errors.detail.no_headers')}</div>}>
      <table data-devtools-headers={p.which} class="mono" style={{ width: '100%', 'border-collapse': 'collapse', 'font-size': '10.5px', 'table-layout': 'fixed' }}>
        <tbody>
          <For each={p.headers}>
            {([name, value]) => (
              <tr style={{ 'border-top': '1px solid var(--border-subtle)' }}>
                <th scope="row" style={{ width: '36%', 'text-align': 'left', 'font-weight': '600', color: 'var(--text-secondary)', padding: '3px 6px 3px 0', 'vertical-align': 'top', 'overflow-wrap': 'anywhere' }}>
                  {name}
                </th>
                <td style={{ color: 'var(--text-primary)', padding: '3px 0', 'overflow-wrap': 'anywhere' }}>
                  {isSensitiveHeader(name) ? <em style={{ color: 'var(--text-muted)' }}>{t('errors.detail.redacted')}</em> : value}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </Show>
  </div>
);

/** `[ms, label]` bars, as wide as their share of the longest. */
export const BarList: Component<{ items: { label: string; ms: number; title?: string }[]; color: string; attr: string }> = (p) => {
  const max = () => Math.max(1, ...p.items.map((i) => i.ms));
  return (
    <div {...{ [p.attr]: '' }}>
      <For each={p.items}>
        {(b) => (
          <div title={b.title ?? b.label} style={{ display: 'grid', 'grid-template-columns': '96px 1fr 60px', gap: '6px', 'align-items': 'center', 'font-size': '10.5px', padding: '1px 0' }}>
            <span class="mono" style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{b.label}</span>
            <span style={{ height: '6px', 'border-radius': '3px', background: 'var(--surface-2)', overflow: 'hidden' }}>
              <span style={{ display: 'block', height: '100%', width: `${Math.max(2, (b.ms / max()) * 100)}%`, background: p.color, 'border-radius': '3px' }} />
            </span>
            <span class="mono" style={{ color: 'var(--text-primary)', 'text-align': 'right' }}>{formatDuration(b.ms)}</span>
          </div>
        )}
      </For>
    </div>
  );
};

/**
 * A request's phases end to end in one bar (queue, DNS, connection, TLS,
 * waiting, download), Chrome-style; with `legend`, the coloured names and
 * durations under it.
 */
export const TimingStack: Component<{ segments: TimingSegment[]; attr: string; legend?: boolean; height?: number }> = (p) => (
  <Show when={p.segments.length > 0}>
    <div {...{ [p.attr]: '' }} style={{ 'margin-bottom': p.legend ? '6px' : '0' }}>
      <div
        role="img"
        aria-label={p.segments.map((s) => `${t(`devtools.timing.${s.key}`)} ${formatDuration(s.ms)}`).join(', ')}
        style={{ display: 'flex', height: `${p.height ?? 8}px`, 'border-radius': '3px', overflow: 'hidden', background: 'var(--surface-2)' }}
      >
        <For each={p.segments}>
          {(s) => <span data-timing-segment={s.key} title={`${t(`devtools.timing.${s.key}`)} ${formatDuration(s.ms)}`} style={{ width: `${s.pct}%`, 'min-width': '2px', background: s.color }} />}
        </For>
      </div>
      <Show when={p.legend}>
        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px 10px', 'margin-top': '4px', 'font-size': '10px', color: 'var(--text-secondary)' }}>
          <For each={p.segments}>
            {(s) => (
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'white-space': 'nowrap' }}>
                <span aria-hidden="true" style={{ width: '7px', height: '7px', 'border-radius': '2px', background: s.color }} />
                {t(`devtools.timing.${s.key}`)} <span class="mono" style={{ color: 'var(--text-primary)' }}>{formatDuration(s.ms)}</span>
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  </Show>
);

/* ── Navigation separators ───────────────────────────────────────────────── */

const NavIcon: Component = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0', color: 'var(--horizon)' }}>
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </svg>
);

const RULE = { flex: '1', height: '1px', 'min-width': '12px', background: 'var(--border-subtle)' } as const;

/**
 * One navigation: a quiet rule with its label, so it marks where a reload
 * happened without competing with the rows. Fills its parent's height.
 */
export const NavLine: Component<{ navId: number; nav: NavMark | null; label: string }> = (p) => (
  <div
    role="separator"
    aria-label={p.label}
    data-devtools-nav={p.navId}
    data-nav-kind={p.nav?.kind ?? 'unknown'}
    title={p.nav?.url}
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: '6px',
      height: '100%',
      'min-height': '22px',
      padding: '0 10px',
      'box-sizing': 'border-box',
      'font-size': '10px',
      'font-weight': '600',
      color: 'var(--text-muted)',
      'white-space': 'nowrap',
      overflow: 'hidden',
    }}
  >
    <NavIcon />
    <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'flex-shrink': '1' }}>{p.label}</span>
    <span aria-hidden="true" style={RULE} />
  </div>
);

/** Several navigations in a row with nothing under the filter, as one line. */
export const NavGap: Component<{ navs: readonly NavMark[]; label: string }> = (p) => (
  <div
    role="separator"
    aria-label={p.label}
    data-devtools-nav-gap={p.navs.length}
    title={p.navs.map((n) => n.url).filter((u, i, a) => a.indexOf(u) === i).join('\n')}
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: '6px',
      height: '100%',
      'min-height': '22px',
      padding: '0 10px',
      'box-sizing': 'border-box',
      'font-size': '10px',
      'font-style': 'italic',
      color: 'var(--text-ghost)',
      'white-space': 'nowrap',
      overflow: 'hidden',
    }}
  >
    <NavIcon />
    <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'flex-shrink': '1' }}>{p.label}</span>
    <span aria-hidden="true" style={{ ...RULE, background: 'transparent', 'border-top': '1px dashed var(--border-subtle)' }} />
  </div>
);

/* ── Empty states ────────────────────────────────────────────────────────── */

export type EmptyIcon = 'network' | 'console' | 'filter' | 'ok' | 'perf';

const EMPTY_ICON_COLOR: Record<EmptyIcon, string> = {
  network: 'var(--horizon)',
  console: 'var(--horizon)',
  filter: 'var(--text-muted)',
  ok: 'var(--green)',
  perf: 'var(--horizon)',
};

/**
 * What to show instead of a list: an icon, what is going on, what to do, and
 * optionally a button and a footnote. Centred in whatever room the list had,
 * so an empty tab reads as a message, not as a broken table.
 */
export const EmptyState: Component<{
  attr: string;
  icon: EmptyIcon;
  title: string;
  hint?: string;
  footnote?: string;
  action?: { label: string; onClick: () => void };
}> = (p) => (
  <div
    {...{ [p.attr]: '' }}
    role="status"
    style={{
      display: 'flex',
      'flex-direction': 'column',
      'align-items': 'center',
      'justify-content': 'center',
      gap: '6px',
      'min-height': '100%',
      padding: '18px 24px',
      'box-sizing': 'border-box',
      'text-align': 'center',
    }}
  >
    <span
      aria-hidden="true"
      style={{
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        width: '30px',
        height: '30px',
        'border-radius': '50%',
        background: `color-mix(in srgb, ${EMPTY_ICON_COLOR[p.icon]} 14%, transparent)`,
        color: EMPTY_ICON_COLOR[p.icon],
      }}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        {p.icon === 'ok' ? (
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        ) : p.icon === 'perf' ? (
          <>
            <path d="M4 18a8 8 0 1 1 16 0" />
            <path d="M12 18l4-6" />
          </>
        ) : p.icon === 'filter' ? (
          <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />
        ) : p.icon === 'console' ? (
          <>
            <path d="M5 8l4 4-4 4" />
            <path d="M12 16h7" />
          </>
        ) : (
          <>
            <path d="M7 4v16M7 20l-3-3M7 20l3-3" />
            <path d="M17 20V4M17 4l-3 3M17 4l3 3" />
          </>
        )}
      </svg>
    </span>
    <div style={{ 'font-size': '12px', 'font-weight': '700', color: 'var(--text-primary)' }}>{p.title}</div>
    <Show when={p.hint}>
      <div style={{ 'font-size': '11px', color: 'var(--text-secondary)', 'max-width': '440px', 'line-height': '1.5' }}>{p.hint}</div>
    </Show>
    <Show when={p.action}>
      {(a) => (
        <button type="button" data-devtools-empty-action onClick={() => a().onClick()} style={{ ...SMALL_BTN, 'margin-top': '2px' }}>
          {a().label}
        </button>
      )}
    </Show>
    <Show when={p.footnote}>
      <div data-devtools-empty-footnote style={{ 'font-size': '10px', color: 'var(--text-muted)', 'margin-top': '2px' }}>
        {p.footnote}
      </div>
    </Show>
  </div>
);
