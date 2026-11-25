/**
 * The small pieces the workspace sidebar and its Library sections share (#122).
 *
 *  - `IconTile`: the 20px leading tile (a colour at ~15% fill with a glyph).
 *  - `SectionLabel`: a collapsible group label, a real button with
 *    `aria-expanded` and `aria-controls`.
 *  - `LibraryRow`: one Library entry (Bookmarks, Notes, ...): tile, label,
 *    right-aligned count and chevron, and an optional actions slot.
 *
 * Hover, focus-within and the "actions appear on hover" rules live in
 * `index.css`, keyed on `data-ws-row` / `data-ws-actions`, because inline
 * styles cannot express them. `data-ws-nav` marks what the arrow keys move
 * between (see `onSidebarKeyDown`).
 */
import { type Component, type JSX, Show } from 'solid-js';

import { t } from '../../i18n';

/** A colour at about 15% over the surface, used for tiles. */
export const tint = (color: string): string => `color-mix(in srgb, ${color} 15%, transparent)`;

export const IconTile: Component<{ color: string; path: string; size?: number }> = (props) => (
  <span
    aria-hidden="true"
    data-ws-tile
    style={{
      display: 'inline-flex',
      'align-items': 'center',
      'justify-content': 'center',
      width: `${props.size ?? 20}px`,
      height: `${props.size ?? 20}px`,
      'border-radius': 'var(--radius-sm)',
      background: tint(props.color),
      color: props.color,
      'flex-shrink': '0',
    }}
  >
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d={props.path} />
    </svg>
  </span>
);

const Chevron: Component<{ open: boolean }> = (props) => (
  <svg
    width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
    style={{ transition: 'transform 150ms', transform: props.open ? 'rotate(0deg)' : 'rotate(-90deg)', 'flex-shrink': '0' }}
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/** A group label: 11px / 500, muted, sentence case, chevron left and count right. */
export const SectionLabel: Component<{
  label: string;
  count?: number | string;
  open: boolean;
  onToggle: () => void;
  /** `data-workspace-section` value. */
  section?: string;
  /** Id of the region this label shows and hides. */
  controls: string;
  /** Nested under another label: indented a step. */
  nested?: boolean;
}> = (props) => (
  <button
    type="button"
    data-ws-nav
    data-workspace-section={props.section}
    aria-expanded={props.open ? 'true' : 'false'}
    aria-controls={props.controls}
    title={t(props.open ? 'workspace.group_collapse' : 'workspace.group_expand', { group: props.label })}
    onClick={() => props.onToggle()}
    style={{
      width: 'calc(100% - 2 * var(--space-2))',
      margin: `0 var(--space-2)`,
      'min-height': '28px',
      display: 'flex',
      'align-items': 'center',
      gap: 'var(--space-2)',
      padding: `0 var(--space-2) 0 ${props.nested ? '16px' : 'var(--space-2)'}`,
      background: 'none',
      border: 'none',
      'border-radius': 'var(--radius-md)',
      cursor: 'pointer',
      color: 'var(--text-muted)',
      'font-family': 'inherit',
      'font-size': 'var(--font-caption)',
      'font-weight': '500',
      'text-align': 'left',
    }}
  >
    <Chevron open={props.open} />
    <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{props.label}</span>
    <Show when={props.count !== undefined && props.count !== ''}>
      <span style={{ 'font-size': 'var(--font-caption)', 'font-weight': '400', 'font-variant-numeric': 'tabular-nums' }}>{props.count}</span>
    </Show>
  </button>
);

/**
 * One Library entry. The main control is a button; `actions` sits beside it
 * (not inside it: a button cannot hold a button) and shows on hover or focus.
 */
export const LibraryRow: Component<{
  label: string;
  color: string;
  icon: string;
  count: number | string;
  open: boolean;
  onToggle: () => void;
  section?: string;
  controls: string;
  actions?: JSX.Element;
}> = (props) => (
  <div
    data-ws-row
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: 'var(--space-1)',
      margin: '0 var(--space-2)',
      'min-height': '32px',
      'border-radius': 'var(--radius-md)',
    }}
  >
    <button
      type="button"
      data-ws-nav
      data-workspace-section={props.section}
      aria-expanded={props.open ? 'true' : 'false'}
      aria-controls={props.controls}
      title={t(props.open ? 'workspace.group_collapse' : 'workspace.group_expand', { group: props.label })}
      onClick={() => props.onToggle()}
      style={{
        flex: '1',
        'min-width': '0',
        'min-height': '32px',
        display: 'flex',
        'align-items': 'center',
        gap: 'var(--space-2)',
        padding: '0 0 0 var(--space-2)',
        background: 'none',
        border: 'none',
        'border-radius': 'var(--radius-md)',
        cursor: 'pointer',
        color: 'var(--text-primary)',
        'font-family': 'inherit',
        'font-size': 'var(--font-ui)',
        'font-weight': '500',
        'text-align': 'left',
      }}
    >
      <IconTile color={props.color} path={props.icon} />
      <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{props.label}</span>
      <span style={{ 'font-size': 'var(--font-caption)', 'font-weight': '400', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums' }}>
        {props.count}
      </span>
      <span style={{ color: 'var(--text-muted)', display: 'flex' }}>
        <Chevron open={props.open} />
      </span>
    </button>
    <Show when={props.actions}>
      <span data-ws-actions style={{ display: 'inline-flex', 'align-items': 'center', 'padding-right': 'var(--space-1)' }}>
        {props.actions}
      </span>
    </Show>
  </div>
);

/** A 24px icon button for a row's hide / close / remove. */
export const rowIconButton = {
  width: '24px',
  height: '24px',
  'border-radius': 'var(--radius-sm)',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  display: 'flex',
  'align-items': 'center',
  'justify-content': 'center',
  padding: '0',
  'flex-shrink': '0',
  color: 'var(--text-muted)',
} as const;

/**
 * Up / Down / Home / End move focus between `[data-ws-nav]` controls in the
 * sidebar. Every control stays in the Tab order too; the arrows are the
 * shortcut, not a replacement. Attach to the sidebar root.
 */
export function onSidebarKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
  const target = e.target as HTMLElement | null;
  const root = e.currentTarget as HTMLElement | null;
  if (!target || !root) return;
  const fromFilter = target.hasAttribute('data-workspace-filter');
  // Home/End belong to a text field; Up/Down leave it only from the filter.
  if (fromFilter && e.key !== 'ArrowDown') return;
  if (!fromFilter && !target.hasAttribute('data-ws-nav')) return;
  const items = [...root.querySelectorAll<HTMLElement>('[data-ws-nav]')].filter((el) => !el.hasAttribute('disabled'));
  if (items.length === 0) return;
  const at = items.indexOf(target);
  let next: number;
  if (fromFilter || e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else next = Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
  e.preventDefault();
  items[next]?.focus();
}
