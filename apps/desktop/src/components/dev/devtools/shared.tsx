/**
 * Pieces every part of the DevTools drawer uses: button styles, a keyboard-
 * navigable tab strip, header tables, and the clipboard.
 */

import { type Component, type JSX, For, Show } from 'solid-js';

import { t } from '../../../i18n';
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

